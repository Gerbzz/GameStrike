//! Narrow ID3 envelopes around a byte-accounted MPEG audio interval.
//! Only one basic v2.3/v2.4 prefix and an exact terminal v1 suffix are accepted.
//! The audio decoder still rejects every unexplained skipped byte.

use super::{
    Control, GuardedSource, MAX_HEADER_CHUNKS, MAX_PACKET_BYTES, SOURCE_BUFFER_BYTES, Source,
    read_at,
};
use std::{
    io::{self, Cursor, Read, Seek, SeekFrom},
    sync::Arc,
};
use symphonia::core::{
    io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions, ReadBytes},
    meta::MetadataOptions,
    probe::Instantiate,
};

pub(super) struct Bounds {
    start: u64,
    end: u64,
    prefix: Option<Vec<u8>>,
}

impl Bounds {
    pub(super) fn len(&self) -> u64 {
        self.end - self.start
    }
}

fn syncsafe(bytes: &[u8]) -> Result<u64, String> {
    if bytes.iter().any(|byte| byte & 0x80 != 0) {
        return Err("invalid ID3 synchsafe size".into());
    }
    Ok(bytes
        .iter()
        .fold(0, |value, byte| (value << 7) | u64::from(*byte)))
}

// The pinned metadata reader treats invalid frame IDs as padding, ignores that
// padding's content and allocates declared frame sizes before reading them.
// Validate the same bounded immutable snapshot it will parse, so a changing file
// cannot substitute an unbounded frame size between validation and parsing.
fn validate_frames(prefix: &[u8]) -> Result<(), String> {
    let header = &prefix[..10];
    if &header[..3] != b"ID3"
        || !matches!(header[3], 3 | 4)
        || header[4] != 0
        || header[5] != 0
        || 10 + syncsafe(&header[6..])? != prefix.len() as u64
    {
        return Err("ID3 snapshot does not match its bounded basic header".into());
    }
    let mut position = 10;
    let mut count = 0;
    while position < prefix.len() {
        let remaining = &prefix[position..];
        if remaining.len() < 10 || remaining[0] == 0 {
            if remaining.iter().any(|byte| *byte != 0) {
                return Err("ID3 padding contains nonzero bytes".into());
            }
            break;
        }
        let frame = &remaining[..10];
        if !frame[..4]
            .iter()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
            || frame[8..] != [0, 0]
        {
            return Err("unsupported or invalid basic ID3 frame header".into());
        }
        let length = if header[3] == 4 {
            syncsafe(&frame[4..8])?
        } else {
            u64::from(u32::from_be_bytes(frame[4..8].try_into().unwrap()))
        };
        if length == 0 || length > (remaining.len() - 10) as u64 {
            return Err("ID3 frame exceeds its bounded tag body".into());
        }
        count += 1;
        if count > MAX_HEADER_CHUNKS {
            return Err("ID3 frame count exceeds decoder bound".into());
        }
        position += 10 + length as usize;
    }
    if count == 0 {
        return Err("a basic ID3 prefix must contain a nonempty frame".into());
    }
    Ok(())
}

pub(super) fn inspect(source: &mut GuardedSource) -> Result<Option<Bounds>, String> {
    let header = read_at::<10>(source, 0)?;
    let start = if &header[..3] == b"ID3" {
        if !matches!(header[3], 3 | 4) || header[4] != 0 || header[5] != 0 {
            return Err("only basic ID3v2.3/v2.4 prefixes without flags are supported".into());
        }
        let end = 10 + syncsafe(&header[6..])?;
        if end > MAX_PACKET_BYTES as u64 || end > source.length {
            return Err("ID3 metadata is oversized or truncated".into());
        }
        end
    } else {
        0
    };
    let suffix_start = source.length.saturating_sub(128);
    let end = if source.length >= 128 && &read_at::<3>(source, suffix_start)? == b"TAG" {
        suffix_start
    } else {
        source.length
    };
    if start >= end {
        return Err("ID3 envelopes overlap or leave no audio".into());
    }
    let prefix = if start != 0 {
        let mut bytes = vec![0; start as usize]; // Header cap precedes allocation.
        source
            .seek(SeekFrom::Start(0))
            .map_err(|error| error.to_string())?;
        source
            .read_exact(&mut bytes)
            .map_err(|error| format!("ID3 snapshot read failed: {error}"))?;
        validate_frames(&bytes)?;
        Some(bytes)
    } else {
        None
    };
    if end - start < 4 {
        return Err("MP3 audio interval is truncated".into());
    }
    let sync = read_at::<2>(source, start)?;
    if sync[0] != 0xff || sync[1] & 0xe0 != 0xe0 {
        return Err("MP3 audio must begin immediately after its validated metadata".into());
    }
    source
        .seek(SeekFrom::Start(0))
        .map_err(|error| error.to_string())?;
    Ok((start != 0 || end != source.length).then_some(Bounds { start, end, prefix }))
}

pub(super) fn window(
    source: MediaSourceStream,
    bounds: Bounds,
    options: &MetadataOptions,
    control: Arc<Control>,
) -> Result<AudioWindow, String> {
    if let Some(prefix) = bounds.prefix {
        let guarded = GuardedSource::new(Source::Owned(Box::new(Cursor::new(prefix))), control)?;
        let mut metadata = MediaSourceStream::new(
            Box::new(guarded),
            MediaSourceStreamOptions {
                buffer_len: SOURCE_BUFFER_BYTES,
            },
        );
        let Instantiate::Metadata(make_reader) = symphonia::default::get_probe()
            .next(&mut metadata)
            .map_err(|error| format!("ID3 probe failed: {error}"))?
        else {
            return Err("validated ID3 prefix was not recognized as metadata".into());
        };
        let _revision = make_reader(options)
            .read_all(&mut metadata)
            .map_err(|error| format!("ID3 content is invalid: {error}"))?;
        if metadata.pos() != bounds.start {
            return Err("ID3 reader did not consume the exact validated prefix".into());
        }
    }
    AudioWindow::new(source, bounds.start, bounds.end)
}

/// Relative positions and reported length cover audio only. Underlying read-ahead
/// may cache metadata, but no suffix byte can reach the MPEG packet decoder.
pub(super) struct AudioWindow {
    inner: MediaSourceStream,
    start: u64,
    length: u64,
    position: u64,
    failed: bool,
}

impl AudioWindow {
    pub(super) fn new(mut inner: MediaSourceStream, start: u64, end: u64) -> Result<Self, String> {
        let length = inner.byte_len().ok_or("audio source length is unknown")?;
        if !inner.is_seekable() || start >= end || end > length {
            return Err("invalid bounded audio interval".into());
        }
        if inner
            .seek(SeekFrom::Start(start))
            .map_err(|error| error.to_string())?
            != start
        {
            return Err("audio source did not seek to its interval".into());
        }
        Ok(Self {
            inner,
            start,
            length: end - start,
            position: 0,
            failed: false,
        })
    }

    fn check(&self) -> io::Result<()> {
        if self.failed {
            Err(io::Error::other("bounded audio source previously failed"))
        } else {
            Ok(())
        }
    }
}

impl Read for AudioWindow {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        self.check()?;
        let count = (self.length - self.position).min(bytes.len() as u64) as usize;
        if count == 0 {
            return Ok(0);
        }
        match self.inner.read(&mut bytes[..count]) {
            Ok(0) => {
                self.failed = true;
                Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "bounded audio is truncated",
                ))
            }
            Ok(read) => {
                self.position += read as u64;
                Ok(read)
            }
            Err(error) => {
                self.failed = true;
                Err(error)
            }
        }
    }
}

impl Seek for AudioWindow {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.check()?;
        let relative = match from {
            SeekFrom::Start(position) => i128::from(position),
            SeekFrom::Current(delta) => i128::from(self.position) + i128::from(delta),
            SeekFrom::End(delta) => i128::from(self.length) + i128::from(delta),
        };
        if !(0..=i128::from(self.length)).contains(&relative) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "seek is outside audio interval",
            ));
        }
        let position = relative as u64;
        let absolute = self.start + position; // Both lie in the validated source interval.
        match self.inner.seek(SeekFrom::Start(absolute)) {
            Ok(actual) if actual == absolute => {
                self.position = position;
                Ok(position)
            }
            Ok(_) => {
                self.failed = true;
                Err(io::Error::other(
                    "audio source returned an unexpected seek position",
                ))
            }
            Err(error) => {
                self.failed = true;
                Err(error)
            }
        }
    }
}

impl MediaSource for AudioWindow {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.length)
    }
}

#[cfg(test)]
#[path = "mp3_tests.rs"]
mod tests;
