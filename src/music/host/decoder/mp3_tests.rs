//! Owned private AudioWindow regressions.
//! All bytes are owned Cursor fixtures; no files, media devices or output.
use super::AudioWindow;
use std::{
    io::{self, Cursor, Read, Seek, SeekFrom},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
};
use symphonia::core::io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions};

#[derive(Default)]
struct SourceState {
    fail_seek: AtomicBool,
    seeks: AtomicUsize,
}

struct ObservedSource {
    bytes: Cursor<Vec<u8>>,
    declared_len: Option<u64>,
    state: Arc<SourceState>,
}

impl Read for ObservedSource {
    fn read(&mut self, target: &mut [u8]) -> io::Result<usize> {
        self.bytes.read(target)
    }
}

impl Seek for ObservedSource {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        self.state.seeks.fetch_add(1, Ordering::SeqCst);
        if self.state.fail_seek.load(Ordering::SeqCst) {
            return Err(io::Error::other("owned fixture seek failure"));
        }
        self.bytes.seek(position)
    }
}

impl MediaSource for ObservedSource {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        self.declared_len
    }
}

fn buffered(source: Box<dyn MediaSource>) -> MediaSourceStream {
    MediaSourceStream::new(
        source,
        MediaSourceStreamOptions {
            buffer_len: 64 * 1024,
        },
    )
}

fn owned(bytes: &[u8]) -> MediaSourceStream {
    buffered(Box::new(Cursor::new(bytes.to_vec())))
}

fn observed(bytes: &[u8], declared_len: Option<u64>) -> (MediaSourceStream, Arc<SourceState>) {
    let state = Arc::new(SourceState::default());
    let source = ObservedSource {
        bytes: Cursor::new(bytes.to_vec()),
        declared_len,
        state: state.clone(),
    };
    (buffered(Box::new(source)), state)
}

#[test]
fn window_exposes_only_its_audio_interval_and_never_reads_a_metadata_suffix() {
    let mut window = AudioWindow::new(owned(b"HEADaudioTAIL"), 4, 9).unwrap();
    assert!(window.is_seekable());
    assert_eq!(window.byte_len(), Some(5));
    assert_eq!(window.stream_position().unwrap(), 0);
    assert_eq!(window.read(&mut []).unwrap(), 0);
    assert_eq!(window.stream_position().unwrap(), 0);

    let mut first = [0; 2];
    window.read_exact(&mut first).unwrap();
    assert_eq!(&first, b"au");
    let mut remainder = [0x55; 8];
    assert_eq!(window.read(&mut remainder).unwrap(), 3);
    assert_eq!(&remainder[..3], b"dio");
    assert_eq!(&remainder[3..], &[0x55; 5]);
    assert_eq!(window.stream_position().unwrap(), 5);
    assert_eq!(window.read(&mut remainder).unwrap(), 0);
    assert_eq!(window.seek(SeekFrom::End(0)).unwrap(), 5);
    assert_eq!(window.read(&mut remainder).unwrap(), 0);
}

#[test]
fn nested_read_ahead_keeps_current_and_end_seeks_relative_to_the_audio_window() {
    let bytes: Vec<u8> = (0_u8..=223).collect();
    let window = AudioWindow::new(owned(&bytes), 13, 213).unwrap();
    let mut outer = buffered(Box::new(window));
    assert_eq!(outer.byte_len(), Some(200));
    let mut first = [0; 3];
    outer.read_exact(&mut first).unwrap();
    assert_eq!(first, [13, 14, 15]);
    assert_eq!(outer.stream_position().unwrap(), 3);

    // Both MediaSourceStreams have read ahead beyond the visible cursor. A raw
    // physical-source Current/End calculation would expose the wrong bytes.
    assert_eq!(outer.seek(SeekFrom::Current(2)).unwrap(), 5);
    let mut next = [0; 1];
    outer.read_exact(&mut next).unwrap();
    assert_eq!(next, [18]);
    assert_eq!(outer.seek(SeekFrom::End(-2)).unwrap(), 198);
    let mut last = [0; 2];
    outer.read_exact(&mut last).unwrap();
    assert_eq!(last, [211, 212]);
    assert_eq!(outer.read(&mut next).unwrap(), 0);
    assert_eq!(outer.seek(SeekFrom::Start(1)).unwrap(), 1);
    outer.read_exact(&mut next).unwrap();
    assert_eq!(next, [14]);
    assert_eq!(outer.stream_position().unwrap(), 2);
}

#[test]
fn invalid_relative_and_overflowing_seeks_leave_the_cursor_and_inner_source_untouched() {
    let (inner, state) = observed(b"0123456789", Some(10));
    let mut window = AudioWindow::new(inner, 2, 7).unwrap();
    let mut first = [0; 2];
    window.read_exact(&mut first).unwrap();
    assert_eq!(&first, b"23");
    let invalid = [
        SeekFrom::Start(6),
        SeekFrom::Start(u64::MAX),
        SeekFrom::Current(-3),
        SeekFrom::Current(i64::MIN),
        SeekFrom::Current(i64::MAX),
        SeekFrom::End(-6),
        SeekFrom::End(1),
        SeekFrom::End(i64::MIN),
        SeekFrom::End(i64::MAX),
    ];
    for position in invalid {
        assert_eq!(window.stream_position().unwrap(), 2);
        let before = state.seeks.load(Ordering::SeqCst);
        assert!(window.seek(position).is_err(), "accepted {position:?}");
        assert_eq!(
            state.seeks.load(Ordering::SeqCst),
            before,
            "invalid {position:?} reached the inner source"
        );
        assert_eq!(window.stream_position().unwrap(), 2);
    }
    let mut next = [0; 1];
    window.read_exact(&mut next).unwrap();
    assert_eq!(&next, b"4");
}

#[test]
fn empty_overlapping_reversed_or_outside_ranges_are_rejected_before_seeking() {
    for (start, end) in [(0, 0), (3, 3), (6, 5), (0, 9), (9, 10), (u64::MAX, 1)] {
        let (inner, state) = observed(b"01234567", Some(8));
        assert!(
            AudioWindow::new(inner, start, end).is_err(),
            "accepted invalid interval {start}..{end}"
        );
        assert_eq!(state.seeks.load(Ordering::SeqCst), 0);
    }
    let (unknown, state) = observed(b"01234567", None);
    assert!(AudioWindow::new(unknown, 1, 3).is_err());
    assert_eq!(state.seeks.load(Ordering::SeqCst), 0);
}

#[test]
fn an_inner_seek_failure_poisons_the_window_before_any_later_operation() {
    let (inner, state) = observed(b"0123456789", Some(10));
    let mut window = AudioWindow::new(inner, 2, 7).unwrap();
    let mut first = [0; 1];
    window.read_exact(&mut first).unwrap();
    assert_eq!(&first, b"2");
    state.fail_seek.store(true, Ordering::SeqCst);
    let before = state.seeks.load(Ordering::SeqCst);
    assert!(window.seek(SeekFrom::Start(3)).is_err());
    assert_eq!(state.seeks.load(Ordering::SeqCst), before + 1);
    state.fail_seek.store(false, Ordering::SeqCst);
    assert!(window.stream_position().is_err());
    assert!(window.read(&mut first).is_err());
    assert_eq!(state.seeks.load(Ordering::SeqCst), before + 1);

    let (inner, state) = observed(b"01234567", Some(8));
    state.fail_seek.store(true, Ordering::SeqCst);
    assert!(AudioWindow::new(inner, 2, 5).is_err());
}

#[test]
fn a_short_inner_source_reports_truncation_instead_of_a_clean_window_end() {
    // The declared length deliberately disagrees with the owned bytes. The
    // decoder must receive an error rather than an invented complete interval.
    let (inner, _) = observed(b"abcd", Some(8));
    let mut window = AudioWindow::new(inner, 1, 7).unwrap();
    assert_eq!(window.byte_len(), Some(6));
    let mut samples = [0x55; 12];
    assert_eq!(window.read(&mut samples).unwrap(), 3);
    assert_eq!(&samples[..3], b"bcd");
    assert_eq!(&samples[3..], &[0x55; 9]);
    assert_eq!(window.stream_position().unwrap(), 3);
    assert_eq!(
        window.read(&mut samples).unwrap_err().kind(),
        io::ErrorKind::UnexpectedEof
    );
    assert!(window.read(&mut samples).is_err());
    assert!(window.stream_position().is_err());
    assert_eq!(window.byte_len(), Some(6));
}
