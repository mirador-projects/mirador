//! File encoding detection for previews.
//!
//! The detection is intentionally heuristic: BOM first, a conservative UTF-16
//! heuristic, a full-file UTF-8 validation, then chardetng. The
//! server only uses this for mirador-generated previews and search; HTML raw
//! bytes keep their own BOM/meta semantics.

use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};

/// Streaming responses only read this much before choosing a charset.
pub const DETECT_WINDOW: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetectionSource {
    Bom,
    Utf8,
    Utf16Heuristic,
    Detector,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Detected {
    pub encoding: &'static Encoding,
    pub bom: bool,
    pub source: DetectionSource,
}

impl Detected {
    /// Human-facing label: encoding name plus ` BOM` when the input had one.
    pub fn label(self) -> String {
        let mut label = self.encoding.name().to_string();
        if self.bom {
            label.push_str(" BOM");
        }
        label
    }

    /// Value for a `Content-Type` charset parameter.
    pub fn charset(self) -> &'static str {
        self.encoding.name()
    }
}

#[derive(Debug)]
pub struct Decoded {
    pub text: String,
    pub detected: Detected,
    /// True when decoding had to insert one or more U+FFFD replacement chars.
    pub had_errors: bool,
}

impl Decoded {
    /// Label for the page: encoding name + BOM + `（有替换）` when needed.
    pub fn label(&self) -> String {
        let mut label = self.detected.label();
        if self.had_errors {
            label.push_str("（有替换）");
        }
        label
    }
}

/// UTF-32 BOMs. encoding_rs would mistake `FF FE 00 00` for UTF-16LE.
pub fn is_utf32_bom(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xFF, 0xFE, 0x00, 0x00]) || bytes.starts_with(&[0x00, 0x00, 0xFE, 0xFF])
}

/// UTF-16 BOM, excluding UTF-32LE's overlapping `FF FE 00 00`.
pub fn has_utf16_bom(bytes: &[u8]) -> bool {
    if is_utf32_bom(bytes) {
        return false;
    }
    bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF])
}

/// UTF-32 is out of preview scope. Only an explicit UTF-32 BOM
/// is recognized; BOM-less UTF-32 is not guessed.
pub fn is_unsupported_utf32(bytes: &[u8]) -> bool {
    is_utf32_bom(bytes)
}

/// Detect an encoding, or `None` for unsupported UTF-32 input.
pub fn detect(bytes: &[u8], allow_utf16_heuristic: bool) -> Option<Detected> {
    if is_unsupported_utf32(bytes) {
        return None;
    }
    if let Some((encoding, _)) = Encoding::for_bom(bytes) {
        return Some(Detected {
            encoding,
            bom: true,
            source: DetectionSource::Bom,
        });
    }
    if allow_utf16_heuristic && let Some(encoding) = utf16_without_bom(bytes) {
        return Some(Detected {
            encoding,
            bom: false,
            source: DetectionSource::Utf16Heuristic,
        });
    }
    if std::str::from_utf8(bytes).is_ok() {
        return Some(Detected {
            encoding: UTF_8,
            bom: false,
            source: DetectionSource::Utf8,
        });
    }

    let mut detector = EncodingDetector::new(Iso2022JpDetection::Allow);
    detector.feed(detection_sample(bytes), true);
    let encoding = detector.guess(None, Utf8Detection::Allow);
    Some(Detected {
        encoding,
        bom: false,
        source: DetectionSource::Detector,
    })
}

/// Decode complete bytes to a UTF-8 `String`, stripping a matching BOM.
pub fn decode(bytes: &[u8], allow_utf16_heuristic: bool) -> Option<Decoded> {
    let detected = detect(bytes, allow_utf16_heuristic)?;
    let (text, had_errors) = detected.encoding.decode_with_bom_removal(bytes);
    Some(Decoded {
        text: text.into_owned(),
        detected,
        had_errors,
    })
}

/// Decode a prefix for streaming `Content-Type` charset selection. The bytes
/// themselves are not rewritten. When `truncated` is true the final byte slice
/// may cut a UTF-8 character in half; trim that incomplete tail before testing
/// UTF-8 validity so a multibyte character straddling the read window is not
/// misdetected as a legacy encoding.
pub fn detect_prefix(
    bytes: &[u8],
    allow_utf16_heuristic: bool,
    truncated: bool,
) -> Option<Detected> {
    let mut candidate = bytes;
    if truncated
        && let Err(error) = std::str::from_utf8(bytes)
        && error.error_len().is_none()
    {
        candidate = &bytes[..error.valid_up_to()];
    }
    detect(candidate, allow_utf16_heuristic)
}

fn detection_sample(bytes: &[u8]) -> &[u8] {
    if bytes.len() <= DETECT_WINDOW {
        return bytes;
    }
    let Some(first_non_ascii) = bytes.iter().position(|byte| !byte.is_ascii()) else {
        return &bytes[..DETECT_WINDOW];
    };
    let start = first_non_ascii.saturating_sub(4096);
    let end = (start + DETECT_WINDOW).min(bytes.len());
    &bytes[start..end]
}

/// Conservative UTF-16LE/BE guess for known text files without a BOM.
/// ASCII-heavy UTF-16 has many NULs in one parity; binary files are left to the
/// normal detector.
fn utf16_without_bom(bytes: &[u8]) -> Option<&'static Encoding> {
    let len = bytes.len().min(4096);
    if len < 8 {
        return None;
    }
    let mut even_nuls = 0usize;
    let mut odd_nuls = 0usize;
    for (index, byte) in bytes[..len].iter().enumerate() {
        if *byte == 0 {
            if index % 2 == 0 {
                even_nuls += 1;
            } else {
                odd_nuls += 1;
            }
        }
    }
    let pairs = len / 2;
    let even_ratio = even_nuls as f64 / pairs as f64;
    let odd_ratio = odd_nuls as f64 / pairs as f64;
    if odd_ratio > 0.30 && even_ratio < 0.02 {
        Some(UTF_16LE)
    } else if even_ratio > 0.30 && odd_ratio < 0.02 {
        Some(UTF_16BE)
    } else {
        None
    }
}
