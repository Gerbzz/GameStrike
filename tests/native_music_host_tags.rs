//! Owned tagged-MP3 fixtures pass through the actual Symphonia adapter.
//! Initial scope: one basic ID3v2.3/v2.4 prefix and one terminal ID3v1 suffix.
#![cfg(all(windows, feature = "native-music-host"))]
use gamestrike::music::{
    Track,
    host::decoder::{SymphoniaDecoder, SymphoniaDecoderFactory},
    playback::{BackendEvent, PlaybackBackend, PlaybackCommand, PlaybackController, PlaybackLease},
    streaming::{DecodedRead, Decoder, MAX_BUFFER_FRAMES},
};
use std::{
    collections::VecDeque,
    io::Cursor,
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

static TESTS: Mutex<()> = Mutex::new(());

fn wait_workers() {
    let deadline = Instant::now() + Duration::from_secs(5);
    while SymphoniaDecoderFactory::active_workers() != 0 {
        assert!(
            Instant::now() < deadline,
            "fixture decoder worker did not exit"
        );
        thread::yield_now();
    }
}

fn serial() -> MutexGuard<'static, ()> {
    let guard = TESTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    wait_workers();
    guard
}

#[derive(Default)]
struct Authority {
    lease: Option<PlaybackLease>,
    events: VecDeque<BackendEvent>,
}

struct Relay(Arc<Mutex<Authority>>);

impl PlaybackBackend for Relay {
    fn load(&mut self, _: &Track, lease: PlaybackLease) -> Result<(), String> {
        self.0.lock().unwrap().lease = Some(lease);
        Ok(())
    }

    fn play(&mut self, _: &PlaybackLease, _: u64) -> Result<(), String> {
        Ok(())
    }

    fn pause(&mut self, _: &PlaybackLease, _: u64) -> Result<(), String> {
        Ok(())
    }

    fn release(&mut self, _: &PlaybackLease) {}

    fn poll(&mut self) -> Option<BackendEvent> {
        self.0.lock().unwrap().events.pop_front()
    }
}

struct Fixture {
    authority: Arc<Mutex<Authority>>,
    controller: PlaybackController,
    lease: PlaybackLease,
}

impl Fixture {
    fn new() -> Self {
        let authority = Arc::new(Mutex::new(Authority::default()));
        let track = Track {
            id: Uuid::from_u128(1),
            title: "Owned tagged-MP3 fixture".into(),
            path: std::env::temp_dir().join("gamestrike-owned-tags-fixture.mp3"),
        };
        let mut controller = PlaybackController::new(Box::new(Relay(authority.clone())));
        controller
            .replace_queue(std::slice::from_ref(&track))
            .unwrap();
        controller
            .dispatch(PlaybackCommand::Play(track.id))
            .unwrap();
        let lease = authority.lock().unwrap().lease.clone().unwrap();
        Self {
            authority,
            controller,
            lease,
        }
    }

    fn activate(&mut self) {
        self.authority
            .lock()
            .unwrap()
            .events
            .push_back(BackendEvent::Ready {
                generation: self.lease.generation(),
            });
        self.controller.poll();
        assert!(self.lease.may_output()); // Controller authority only; no output adapter.
    }

    fn collect(&mut self, bytes: Vec<u8>) -> (Vec<[f32; 2]>, Result<(), String>) {
        let mut decoder: SymphoniaDecoder = SymphoniaDecoderFactory::new()
            .from_source(Box::new(Cursor::new(bytes)), self.lease.clone())
            .unwrap();
        let mut pcm = Vec::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        let result = loop {
            assert!(
                Instant::now() < deadline,
                "fixture decoder did not complete"
            );
            match decoder.poll(MAX_BUFFER_FRAMES) {
                Ok(DecodedRead::Frames {
                    sample_rate,
                    frames,
                }) => {
                    assert_eq!(sample_rate, 44_100);
                    assert!(!frames.is_empty() && frames.len() <= MAX_BUFFER_FRAMES);
                    assert!(frames.iter().all(|frame| *frame == [0.0, 0.0]));
                    pcm.extend(frames);
                    if !self.lease.may_output() {
                        self.activate();
                    }
                }
                Ok(DecodedRead::Pending) => thread::yield_now(),
                Ok(DecodedRead::End) => break Ok(()),
                Err(error) => break Err(error),
            }
        };
        decoder.release();
        drop(decoder);
        wait_workers();
        (pcm, result)
    }
}

// Original MPEG-1 Layer III silence: 128 kb/s, 44.1 kHz stereo, no CRC,
// zero side information and zero coded coefficients. Three complete frames.
fn audio() -> Vec<u8> {
    let mut frame = vec![0; 417];
    frame[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0]);
    frame.repeat(3)
}

fn prefix(version: u8) -> Vec<u8> {
    // 13-byte body: TIT2 header + 3-byte encoded title "A" and terminator.
    // v2.3 uses ISO-8859-1; v2.4 uses UTF-8. Both sizes are the literal value 3.
    let mut bytes = b"ID3\0\0\0\0\0\0\x0dTIT2\0\0\0\x03\0\0\0A\0".to_vec();
    bytes[3] = version;
    bytes[20] = if version == 4 { 3 } else { 0 };
    bytes
}

fn suffix() -> Vec<u8> {
    let mut bytes = vec![0; 128];
    bytes[..3].copy_from_slice(b"TAG");
    bytes[3] = b'A';
    bytes
}

#[test]
fn basic_id3v23_and_v24_prefixes_preserve_pcm_and_clean_completion() {
    let _guard = serial();
    for version in [3, 4] {
        let mut bytes = prefix(version);
        bytes.extend(audio());
        let (pcm, result) = Fixture::new().collect(bytes);
        assert_eq!(
            pcm.len(),
            3456,
            "ID3v2.{version} did not preserve audio: {result:?}"
        );
        assert_eq!(
            result,
            Ok(()),
            "valid ID3v2.{version} prefix blocked clean EOF"
        );
    }
}

#[test]
fn valid_frame_extents_do_not_bypass_metadata_content_validation() {
    let _guard = serial();
    let mut bytes = prefix(4);
    bytes[20] = 0xff; // Invalid TIT2 encoding; tag and frame extents remain valid.
    bytes.extend(audio());
    let (pcm, result) = Fixture::new().collect(bytes);
    assert!(
        pcm.is_empty(),
        "invalid metadata content reached audio decoding"
    );
    assert!(
        result.is_err(),
        "invalid TIT2 encoding bypassed its content parser"
    );
}

#[test]
fn a_prefix_cannot_swallow_a_whole_audio_frame_as_unvalidated_padding() {
    let _guard = serial();
    for version in [3, 4] {
        let mut bytes = prefix(version);
        // 430 = 13 bytes of TIT2 + the first complete 417-byte MPEG frame.
        // A parser that ignores this nonzero remainder would expose two intact
        // frames and could incorrectly certify clean EOF after losing audio.
        bytes[6..10].copy_from_slice(&[0, 0, 3, 0x2e]);
        bytes.extend(audio());
        let (_, result) = Fixture::new().collect(bytes);
        assert!(
            result.is_err(),
            "ID3v2.{version} silently swallowed a whole audio frame"
        );
    }
}

#[test]
fn zero_padding_after_a_complete_tag_frame_preserves_audio_and_completion() {
    let _guard = serial();
    for version in [3, 4] {
        let mut bytes = prefix(version);
        bytes[9] = 21; // The 13-byte TIT2 frame followed by eight zero bytes.
        bytes.extend_from_slice(&[0; 8]);
        bytes.extend(audio());
        let (pcm, result) = Fixture::new().collect(bytes);
        assert_eq!(pcm.len(), 3456, "zero padding changed audio: {result:?}");
        assert_eq!(result, Ok(()), "valid zero padding blocked clean EOF");
    }
}

#[test]
fn zero_padding_cannot_hide_nonzero_audio_bytes_later_in_the_tag_extent() {
    let _guard = serial();
    for version in [3, 4] {
        let mut bytes = prefix(version);
        // 438 = TIT2 (13) + zero padding (8) + one MPEG frame (417).
        bytes[6..10].copy_from_slice(&[0, 0, 3, 0x36]);
        bytes.extend_from_slice(&[0; 8]);
        bytes.extend(audio());
        let (_, result) = Fixture::new().collect(bytes);
        assert!(
            result.is_err(),
            "ID3v2.{version} ignored nonzero data after padding began"
        );
    }
}

#[test]
fn a_frame_extent_must_fit_the_remaining_tag_body_before_payload_allocation() {
    let _guard = serial();
    for version in [3, 4] {
        let mut too_long = prefix(version);
        too_long[17] = 4; // Only three bytes remain after the TIT2 header.
        let mut huge = prefix(version);
        let huge_size = if version == 4 {
            [0x7f, 0x7f, 0x7f, 0x7f] // Maximum syncsafe frame size.
        } else {
            [0xff, 0xff, 0xff, 0xff] // Maximum v2.3 big-endian frame size.
        };
        huge[14..18].copy_from_slice(&huge_size);
        for (name, mut bytes) in [("overrun", too_long), ("huge frame", huge)] {
            bytes.extend(audio());
            let (pcm, result) = Fixture::new().collect(bytes);
            assert!(pcm.is_empty(), "invalid frame extent became audio");
            assert!(result.is_err(), "ID3v2.{version} {name} was accepted");
        }
    }
}

#[test]
fn a_declared_prefix_must_not_overlap_the_terminal_suffix() {
    let _guard = serial();
    let mut bytes = prefix(4);
    // Source length is 1402; the terminal TAG begins at 1274. Declaring a
    // 1265-byte body makes the prefix end at 1275, inside that separate suffix.
    bytes[6..10].copy_from_slice(&[0, 0, 9, 0x71]);
    bytes.extend(audio());
    bytes.extend(suffix());
    let (_, result) = Fixture::new().collect(bytes);
    assert!(
        result.is_err(),
        "overlapping metadata intervals were accepted"
    );
}

#[test]
fn mpeg_looking_bytes_inside_a_declared_apic_payload_remain_opaque() {
    let _guard = serial();
    // APIC payload: encoding/MIME/type/description (13), image signature (8),
    // then 417 owned binary bytes. Its declared extent is 438; the full tag
    // body including the APIC header is 448. This test concerns tag framing,
    // not image decoding or validation of the opaque image payload.
    let mut bytes = b"ID3\x04\0\0\0\0\x03\x40APIC\0\0\x03\x36\0\0".to_vec();
    bytes.extend_from_slice(b"\0image/png\0\x03\0");
    bytes.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    bytes.extend_from_slice(&audio()[..417]);
    bytes.extend(audio());
    let (pcm, result) = Fixture::new().collect(bytes);
    assert_eq!(pcm.len(), 3456, "APIC payload changed audio: {result:?}");
    assert_eq!(result, Ok(()), "opaque APIC bytes were scanned as padding");
}

#[test]
fn a_terminal_id3v1_suffix_never_becomes_extra_audio() {
    let _guard = serial();
    let mut with_mpeg_bytes = suffix();
    // A complete low-bitrate silent MPEG frame fits inside the metadata payload.
    // A bounded audio interval must prevent the MPA resync scanner decoding it.
    let mut embedded = vec![0; 104];
    embedded[..4].copy_from_slice(&[0xff, 0xfb, 0x10, 0]);
    with_mpeg_bytes[8..112].copy_from_slice(&embedded);
    for tag in [suffix(), with_mpeg_bytes] {
        let mut bytes = audio();
        bytes.extend(tag);
        let (pcm, result) = Fixture::new().collect(bytes);
        assert_eq!(
            pcm.len(),
            3456,
            "ID3v1 metadata was decoded or audio was lost: {result:?}"
        );
        assert_eq!(result, Ok(()));
    }
}

#[test]
fn validated_prefix_and_suffix_can_bound_the_same_audio_interval() {
    let _guard = serial();
    let mut bytes = prefix(4);
    bytes.extend(audio());
    bytes.extend(suffix());
    let (pcm, result) = Fixture::new().collect(bytes);
    assert_eq!(
        pcm.len(),
        3456,
        "tag accounting changed the audio: {result:?}"
    );
    assert_eq!(result, Ok(()));
}

#[test]
fn validated_metadata_without_audio_cannot_receive_clean_completion() {
    let _guard = serial();
    let mut both = prefix(4);
    both.extend(suffix());
    for bytes in [prefix(3), prefix(4), suffix(), both] {
        let (pcm, result) = Fixture::new().collect(bytes);
        assert!(pcm.is_empty(), "metadata alone became audio");
        assert!(result.is_err(), "metadata alone received clean EOF");
    }
}

#[test]
fn validated_tags_do_not_forgive_junk_before_between_or_after_audio_packets() {
    let _guard = serial();
    let raw = audio();
    for position in [0, 834, 1251] {
        let mut bytes = prefix(4);
        bytes.extend_from_slice(&raw[..position]);
        bytes.extend_from_slice(&[0x12, 0x34, 0x56, 0x78, 0x90]);
        bytes.extend_from_slice(&raw[position..]);
        bytes.extend(suffix());
        let (_, result) = Fixture::new().collect(bytes);
        assert!(
            result.is_err(),
            "unaccounted bytes at audio offset {position} received clean EOF"
        );
    }
}

#[test]
fn tags_cannot_hide_a_partial_mpeg_header_or_packet_body() {
    let _guard = serial();
    let raw = audio();
    let mut partial_header = raw.clone();
    partial_header.extend_from_slice(&[0xff, 0xfb, 0x90]);
    let partial_body = raw[..1250].to_vec();
    for (name, broken, expected_pcm) in [
        ("partial header", partial_header, 3456),
        ("partial body", partial_body, 2304),
    ] {
        let mut bytes = prefix(4);
        bytes.extend(broken);
        bytes.extend(suffix());
        let (pcm, result) = Fixture::new().collect(bytes);
        assert_eq!(
            pcm.len(),
            expected_pcm,
            "{name} did not reach its decoded boundary: {result:?}"
        );
        assert!(result.is_err(), "{name} was hidden by tag accounting");
    }
}

#[test]
fn invalid_or_out_of_scope_id3_cannot_create_a_metadata_allowance() {
    let _guard = serial();
    let mut excessive = prefix(4);
    excessive[9] = 14; // Would consume the first MPEG sync byte as tag padding.
    let mut nonsyncsafe = prefix(4);
    nonsyncsafe[6] = 0x80;
    let mut unsupported_flags = prefix(4);
    unsupported_flags[5] = 0x10; // Footer is outside this deliberately basic scope.
    // Empty bodies are deliberately unsupported by this adapter's initial
    // scope, rather than asserted to be universally malformed ID3 metadata.
    let empty = b"ID3\x04\0\0\0\0\0\0".to_vec();
    for (name, tag) in [
        ("oversized extent", excessive),
        ("nonsyncsafe size", nonsyncsafe),
        ("unsupported flags", unsupported_flags),
        ("unsupported empty body", empty),
    ] {
        let mut bytes = tag;
        bytes.extend(audio());
        let (_, result) = Fixture::new().collect(bytes);
        assert!(result.is_err(), "{name} received clean EOF");
    }
    // A real truncated body ends before its declared 23-byte tag extent. This
    // must be an error even though it contains no audio that could be lost.
    let truncated = prefix(4)[..18].to_vec();
    let (pcm, result) = Fixture::new().collect(truncated);
    assert!(pcm.is_empty());
    assert!(result.is_err(), "a truncated ID3 body received clean EOF");
}

#[test]
fn short_or_nonterminal_tag_markers_cannot_hide_trailing_bytes() {
    let _guard = serial();
    let mut short = suffix();
    short.pop();
    let mut nonterminal = suffix();
    nonterminal.push(0x12);
    for tag in [short, nonterminal] {
        let mut bytes = audio();
        bytes.extend(tag);
        let (pcm, result) = Fixture::new().collect(bytes);
        assert_eq!(
            pcm.len(),
            3456,
            "malformed suffix changed audio: {result:?}"
        );
        assert!(
            result.is_err(),
            "a non-exact terminal TAG received clean EOF"
        );
    }
}

#[test]
fn accounted_id3_spans_do_not_excuse_an_unaccounted_xing_info_frame() {
    let _guard = serial();
    let mut info = vec![0; 417];
    info[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0]);
    info[36..40].copy_from_slice(b"Xing");
    let mut bytes = prefix(4);
    bytes.extend(info);
    bytes.extend(audio());
    bytes.extend(suffix());
    let (pcm, result) = Fixture::new().collect(bytes);
    assert_eq!(
        pcm.len(),
        3456,
        "fixture did not reach audio after Info metadata: {result:?}"
    );
    assert!(
        result.is_err(),
        "ID3 allowances must not silently forgive another skipped span"
    );
}
