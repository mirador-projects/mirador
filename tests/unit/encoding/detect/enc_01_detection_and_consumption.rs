//! ENC-01: detection order, decoding, labels and preview/source/search/offline
//! consumption.
//!
//! Detection thresholds, sampling windows and prefix trimming are exercised
//! against `mirador::encoding` directly. Preview, source, search, cache, safe
//! mode and offline package behaviour go through the real router and the real
//! offline builder so the "检测编码" labels and charsets are asserted on the
//! actual responses.

use std::io::{Read as _, Write as _};

use encoding_rs::{GBK, ISO_2022_JP, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE};
use mirador::encoding::{
    DETECT_WINDOW, DetectionSource, decode, detect, detect_prefix, has_utf16_bom,
    is_unsupported_utf32, is_utf32_bom,
};
use mirador::offline::build_zip;

use super::support::*;

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

fn gbk(text: &str) -> Vec<u8> {
    GBK.encode(text).0.into_owned()
}

fn sjis(text: &str) -> Vec<u8> {
    SHIFT_JIS.encode(text).0.into_owned()
}

fn utf16le_bom(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xFE];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    bytes
}

fn utf16be_bom(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xFE, 0xFF];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    bytes
}

fn utf32le_bom(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xFE, 0x00, 0x00];
    for ch in text.chars() {
        bytes.extend_from_slice(&u32::from(ch).to_le_bytes());
    }
    bytes
}

fn utf32be_bom(text: &str) -> Vec<u8> {
    let mut bytes = vec![0x00, 0x00, 0xFE, 0xFF];
    for ch in text.chars() {
        bytes.extend_from_slice(&u32::from(ch).to_be_bytes());
    }
    bytes
}

fn name_of(bytes: &[u8], allow_utf16: bool) -> &'static str {
    detect(bytes, allow_utf16).unwrap().encoding.name()
}

fn decoded(bytes: &[u8]) -> mirador::encoding::Decoded {
    decode(bytes, true).unwrap()
}

const GBK_RICH: &str =
    "这是一个用于编码检测的中文句子，包含足够多的中文字符，以便编码检测器能够正确识别。";
const SJIS_RICH: &str = "日本語のテキストです。これは日本語の文章です。";

// ---------------------------------------------------------------------------
// Detection order, BOM handling and labels
// ---------------------------------------------------------------------------

#[test]
fn detection_order_rejects_utf32_bom_before_bom_utf16_and_utf8() {
    let utf32le = utf32le_bom("A");
    let utf32be = utf32be_bom("A");
    for bytes in [&utf32le, &utf32be] {
        assert!(is_utf32_bom(bytes));
        assert!(is_unsupported_utf32(bytes));
        assert!(!has_utf16_bom(bytes), "UTF-32 BOM must not read as UTF-16");
        assert!(detect(bytes, true).is_none());
        assert!(detect(bytes, false).is_none());
        assert!(decode(bytes, true).is_none());
        assert!(detect_prefix(bytes, true, false).is_none());
    }
    // `FF FE 00 00` is UTF-32LE, never UTF-16LE.
    assert!(is_utf32_bom(&[0xFF, 0xFE, 0x00, 0x00]));
    assert!(!is_utf32_bom(&[0xFF, 0xFE]));
    assert!(has_utf16_bom(&[0xFF, 0xFE, 0x41, 0x00]));
    assert!(has_utf16_bom(&[0xFE, 0xFF, 0x00, 0x41]));
    assert!(!is_utf32_bom(&[0x00, 0x00, 0xFE, 0xFE]));
    assert!(!is_utf32_bom(&[0xFF, 0xFE, 0x00, 0x01]));

    // UTF-8 BOM is detected as BOM, not as plain UTF-8 validation.
    let utf8_bom = decoded(b"\xEF\xBB\xBFhi\n");
    assert_eq!(utf8_bom.detected.encoding, UTF_8);
    assert!(utf8_bom.detected.bom);
    assert_eq!(utf8_bom.detected.source, DetectionSource::Bom);
    assert_eq!(utf8_bom.text, "hi\n");
    assert!(!utf8_bom.had_errors);
    assert_eq!(utf8_bom.label(), "UTF-8 BOM");
    assert_eq!(utf8_bom.detected.charset(), "UTF-8");

    // UTF-16 BOM wins over the NUL-ratio heuristic.
    let le = decoded(b"\xFF\xFE\x41\x00\x42\x00");
    assert_eq!(le.detected.encoding, UTF_16LE);
    assert_eq!(le.detected.source, DetectionSource::Bom);
    assert_eq!(le.text, "AB");
    assert_eq!(le.label(), "UTF-16LE BOM");
    assert_eq!(le.detected.charset(), "UTF-16LE");
    let be = decoded(&utf16be_bom("AB"));
    assert_eq!(be.detected.encoding, UTF_16BE);
    assert_eq!(be.detected.source, DetectionSource::Bom);
    assert_eq!(be.text, "AB");
    assert_eq!(be.label(), "UTF-16BE BOM");
    assert_eq!(be.detected.charset(), "UTF-16BE");

    // Plain valid UTF-8 has no BOM and comes from UTF-8 validation.
    let plain = decoded("中文 UTF-8\n".as_bytes());
    assert_eq!(plain.detected.encoding, UTF_8);
    assert!(!plain.detected.bom);
    assert_eq!(plain.detected.source, DetectionSource::Utf8);
    assert_eq!(plain.label(), "UTF-8");
    assert_eq!(plain.detected.charset(), "UTF-8");
}

#[test]
fn bom_decoding_strips_bom_and_flags_replacement_characters() {
    let utf8_only = decoded(b"\xEF\xBB\xBF");
    assert_eq!(utf8_only.text, "");
    assert_eq!(utf8_only.label(), "UTF-8 BOM");
    assert!(!utf8_only.had_errors);

    let utf16_only = decoded(b"\xFF\xFE");
    assert_eq!(utf16_only.text, "");
    assert_eq!(utf16_only.label(), "UTF-16LE BOM");
    assert!(!utf16_only.had_errors);

    let utf16be_only = decoded(b"\xFE\xFF");
    assert_eq!(utf16be_only.text, "");
    assert_eq!(utf16be_only.label(), "UTF-16BE BOM");

    let utf32_only = detect(b"\xFF\xFE\x00\x00", true);
    assert!(utf32_only.is_none());
    assert!(decode(b"\x00\x00\xFE\xFF", true).is_none());

    // A BOM plus invalid bytes decodes with replacements and says so.
    let bad_utf8 = decoded(b"\xEF\xBB\xBF\xFF");
    assert_eq!(bad_utf8.detected.encoding, UTF_8);
    assert_eq!(bad_utf8.detected.source, DetectionSource::Bom);
    assert!(bad_utf8.had_errors);
    assert!(bad_utf8.text.contains('\u{FFFD}'));
    assert_eq!(bad_utf8.label(), "UTF-8 BOM（有替换）");
    assert_eq!(bad_utf8.detected.charset(), "UTF-8");

    // A lone high surrogate after the UTF-16LE BOM is a decode error.
    let bad_utf16le = decoded(&[0xFF, 0xFE, 0x00, 0xD8, 0x41, 0x00]);
    assert_eq!(bad_utf16le.detected.encoding, UTF_16LE);
    assert!(bad_utf16le.had_errors);
    assert!(bad_utf16le.text.contains('\u{FFFD}'));
    assert!(bad_utf16le.text.ends_with('A'));
    assert_eq!(bad_utf16le.label(), "UTF-16LE BOM（有替换）");
    // charsets never include the BOM suffix; only labels do.
    assert_eq!(bad_utf16le.detected.charset(), "UTF-16LE");

    let bad_utf16be = decoded(&[0xFE, 0xFF, 0xD8, 0x00, 0x00, 0x41]);
    assert_eq!(bad_utf16be.detected.encoding, UTF_16BE);
    assert!(bad_utf16be.had_errors);
    assert_eq!(bad_utf16be.label(), "UTF-16BE BOM（有替换）");

    // A valid BOM file is not flagged.
    let clean = decoded(&utf16le_bom("中文\n"));
    assert_eq!(clean.text, "中文\n");
    assert!(!clean.had_errors);
    assert_eq!(clean.label(), "UTF-16LE BOM");
}

#[test]
fn utf16_heuristic_requires_eight_bytes_and_respects_nul_ratio_thresholds() {
    // len < 8: no guess; the ASCII+NUL bytes are valid UTF-8.
    let short = detect(b"A\x00B\x00C\x00", true).unwrap();
    assert_eq!(short.encoding, UTF_8);
    assert_eq!(short.source, DetectionSource::Utf8);

    // len == 8: odd positions are NULs => UTF-16LE heuristic.
    let le = decoded(b"A\x00B\x00C\x00D\x00");
    assert_eq!(le.detected.encoding, UTF_16LE);
    assert_eq!(le.detected.source, DetectionSource::Utf16Heuristic);
    assert!(!le.detected.bom);
    assert_eq!(le.text, "ABCD");
    assert_eq!(le.label(), "UTF-16LE");
    assert_eq!(le.detected.charset(), "UTF-16LE");

    let be = decoded(b"\x00A\x00B\x00C\x00D");
    assert_eq!(be.detected.encoding, UTF_16BE);
    assert_eq!(be.detected.source, DetectionSource::Utf16Heuristic);
    assert_eq!(be.text, "ABCD");
    assert_eq!(be.label(), "UTF-16BE");

    // allow_utf16_heuristic=false proves the heuristic runs before UTF-8
    // validation: the same bytes are then accepted as UTF-8 with NULs.
    assert_eq!(name_of(b"A\x00B\x00C\x00D\x00", false), "UTF-8");
    assert_eq!(name_of(b"\x00A\x00B\x00C\x00D", false), "UTF-8");

    // 10 pairs: 3/10 odd NULs is exactly 0.30 and is not strictly > 0.30.
    let mut odd_three = vec![b'A'; 20];
    for index in [1usize, 3, 5] {
        odd_three[index] = 0;
    }
    assert_eq!(name_of(&odd_three, true), "UTF-8");

    // 4/10 = 0.40 odd NULs and no even NULs => UTF-16LE.
    let mut odd_four = vec![b'A'; 20];
    for index in [1usize, 3, 5, 7] {
        odd_four[index] = 0;
    }
    assert_eq!(name_of(&odd_four, true), "UTF-16LE");

    // One even NUL is 1/10 = 0.10, which fails the < 0.02 requirement.
    let mut le_contaminated = odd_four.clone();
    le_contaminated[0] = 0;
    assert_eq!(name_of(&le_contaminated, true), "UTF-8");

    // Mirror thresholds for UTF-16BE.
    let mut even_four = vec![b'A'; 20];
    for index in [0usize, 2, 4, 6] {
        even_four[index] = 0;
    }
    let be_detected = detect(&even_four, true).unwrap();
    assert_eq!(be_detected.encoding, UTF_16BE);
    assert_eq!(be_detected.source, DetectionSource::Utf16Heuristic);
    let mut be_contaminated = even_four.clone();
    be_contaminated[1] = 0;
    assert_eq!(name_of(&be_contaminated, true), "UTF-8");

    // Only the first min(len, 4096) bytes take part in the ratios. The first
    // 4096 bytes are `A\0` pairs; the 4096 zero bytes after them would break
    // the ratio if the whole file were counted.
    let mut capped = vec![0u8; 8192];
    for pair in 0..2048 {
        capped[pair * 2] = b'A';
    }
    let detected = detect(&capped, true).unwrap();
    assert_eq!(detected.encoding, UTF_16LE);
    assert_eq!(detected.source, DetectionSource::Utf16Heuristic);

    // Chinese-heavy UTF-16 without a BOM has almost no NULs, so the heuristic
    // declines and chardetng falls back to a single-byte encoding.
    let cn_le: Vec<u8> = "中文内容测试文本"
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    let cn_le_detected = detect(&cn_le, true).unwrap();
    assert_eq!(cn_le_detected.encoding.name(), "windows-1252");
    assert_eq!(cn_le_detected.source, DetectionSource::Detector);
    assert_eq!(cn_le_detected.label(), "windows-1252");
    let cn_be: Vec<u8> = "中文内容测试文本"
        .encode_utf16()
        .flat_map(|unit| unit.to_be_bytes())
        .collect();
    let cn_be_detected = detect(&cn_be, true).unwrap();
    assert_eq!(cn_be_detected.encoding.name(), "windows-1250");
    assert_eq!(cn_be_detected.source, DetectionSource::Detector);
}

#[test]
fn short_ascii_empty_and_legacy_text_detection() {
    // Empty input is valid UTF-8 and has zero lines when split on '\n'.
    let empty = decoded(b"");
    assert_eq!(empty.detected.encoding, UTF_8);
    assert_eq!(empty.detected.source, DetectionSource::Utf8);
    assert_eq!(empty.text, "");
    assert_eq!(empty.label(), "UTF-8");
    assert_eq!(empty.text.split('\n').count(), 1);

    for short in [&b"a"[..], b"plain text\n", "短".as_bytes()] {
        let value = decoded(short);
        assert_eq!(value.detected.encoding, UTF_8);
        assert_eq!(value.detected.source, DetectionSource::Utf8);
        assert!(!value.had_errors);
    }

    // chardetng path for GBK and Shift_JIS.
    let gbk_bytes = gbk(GBK_RICH);
    let gbk_value = decoded(&gbk_bytes);
    assert_eq!(gbk_value.detected.encoding.name(), "GBK");
    assert_eq!(gbk_value.detected.source, DetectionSource::Detector);
    assert_eq!(gbk_value.text, GBK_RICH);
    assert_eq!(gbk_value.label(), "GBK");
    assert!(!gbk_value.had_errors);
    assert_eq!(gbk_value.detected.charset(), "GBK");

    let sjis_bytes = sjis(SJIS_RICH);
    let sjis_value = decoded(&sjis_bytes);
    assert_eq!(sjis_value.detected.encoding.name(), "Shift_JIS");
    assert_eq!(sjis_value.detected.source, DetectionSource::Detector);
    assert_eq!(sjis_value.text, SJIS_RICH);
    assert_eq!(sjis_value.label(), "Shift_JIS");
    assert_eq!(sjis_value.detected.charset(), "Shift_JIS");

    // ISO-2022-JP is a 7-bit encoding: every byte passes UTF-8 validation
    // first, so it is labelled UTF-8 and the escape sequences stay literal.
    let iso = ISO_2022_JP.encode("日本語のテキストです。").0.into_owned();
    assert!(iso.iter().all(|byte| byte.is_ascii()));
    let iso_detected = detect(&iso, true).unwrap();
    assert_eq!(iso_detected.encoding, UTF_8);
    assert_eq!(iso_detected.source, DetectionSource::Utf8);
    assert_eq!(iso_detected.label(), "UTF-8");
    let iso_decoded = decoded(&iso);
    assert!(!iso_decoded.had_errors);
    assert!(iso_decoded.text.contains('\u{1b}'));
    assert!(!iso_decoded.text.contains("日本語"));
}

#[test]
fn chardetng_sampling_uses_the_window_around_the_first_non_ascii_byte() {
    // All-ASCII input never reaches the detector: full UTF-8 validation runs
    // first and succeeds (the detector's all-ASCII sampling branch is not
    // reachable through `detect`).
    let ascii = vec![b'a'; DETECT_WINDOW * 2];
    let ascii_detected = detect(&ascii, true).unwrap();
    assert_eq!(ascii_detected.encoding, UTF_8);
    assert_eq!(ascii_detected.source, DetectionSource::Utf8);

    // <= 64 KiB: all bytes are sampled.
    let gbk_bytes = gbk(GBK_RICH);
    let small = gbk_bytes.clone();
    assert_eq!(name_of(&small, true), "GBK");

    // > 64 KiB with a long ASCII prefix: the sample starts 4096 bytes before
    // the first non-ASCII byte so the legacy text is included.
    let mut late = vec![b'a'; DETECT_WINDOW + 1024];
    late.extend_from_slice(&gbk_bytes);
    assert_eq!(name_of(&late, true), "GBK");

    // The sample is capped at 64 KiB from that start: conflicting bytes after
    // the window do not influence the guess.
    let first = 70_000usize;
    let mut conflicting = vec![b'a'; 200_000];
    conflicting[first..first + gbk_bytes.len()].copy_from_slice(&gbk_bytes);
    let sjis_bytes = sjis(SJIS_RICH);
    conflicting[150_000..150_000 + sjis_bytes.len()].copy_from_slice(&sjis_bytes);
    let start = first - 4096;
    let end = (start + DETECT_WINDOW).min(conflicting.len());
    let full = detect(&conflicting, true).unwrap();
    let sampled = detect(&conflicting[start..end], true).unwrap();
    assert_eq!(full.encoding.name(), "GBK");
    assert_eq!(full.encoding, sampled.encoding);
    assert_eq!(full.source, DetectionSource::Detector);

    // First non-ASCII byte within the first 4096 bytes: the sample starts at
    // byte 0 and covers the first 64 KiB; the Shift_JIS tail at 70 KiB is
    // outside the window.
    let mut early = vec![b'a'; 150_000];
    early[100..100 + gbk_bytes.len()].copy_from_slice(&gbk_bytes);
    early[70_000..70_000 + sjis_bytes.len()].copy_from_slice(&sjis_bytes);
    let early_detected = detect(&early, true).unwrap();
    let first_window = detect(&early[..DETECT_WINDOW], true).unwrap();
    assert_eq!(early_detected.encoding.name(), "GBK");
    assert_eq!(early_detected.encoding, first_window.encoding);
}

#[test]
fn detect_prefix_trims_only_an_incomplete_utf8_tail() {
    // A complete multibyte character straddling the window end.
    let mut straddle = vec![b'a'; DETECT_WINDOW - 1];
    straddle.extend_from_slice("中".as_bytes());
    let prefix = &straddle[..DETECT_WINDOW];
    let trimmed = detect_prefix(prefix, true, true).unwrap();
    assert_eq!(trimmed.encoding, UTF_8);
    assert_eq!(trimmed.source, DetectionSource::Utf8);
    // Without the truncation flag the same bytes are not valid UTF-8.
    let untrimmed = detect_prefix(prefix, true, false).unwrap();
    assert_eq!(untrimmed.encoding.name(), "windows-1252");

    // Cut after one byte and after two bytes of the three-byte character.
    let mut cut_one = vec![b'a'; DETECT_WINDOW - 2];
    cut_one.extend_from_slice(&"中".as_bytes()[..1]);
    assert_eq!(detect_prefix(&cut_one, true, true).unwrap().encoding, UTF_8);
    assert_eq!(
        detect_prefix(&cut_one, true, false)
            .unwrap()
            .encoding
            .name(),
        "windows-1252"
    );
    let mut cut_two = vec![b'a'; DETECT_WINDOW - 1];
    cut_two.extend_from_slice(&"中".as_bytes()[..2]);
    assert_eq!(detect_prefix(&cut_two, true, true).unwrap().encoding, UTF_8);
    assert_eq!(
        detect_prefix(&cut_two, true, false)
            .unwrap()
            .encoding
            .name(),
        "windows-1252"
    );

    // An invalid byte is not an incomplete tail: error_len() is Some, so the
    // prefix is not trimmed and the detector decides.
    let mut invalid_end = vec![b'a'; DETECT_WINDOW - 1];
    invalid_end.push(0xFF);
    assert_eq!(
        detect_prefix(&invalid_end, true, true)
            .unwrap()
            .encoding
            .name(),
        "windows-1252"
    );
    assert_eq!(
        detect_prefix(&invalid_end, true, false)
            .unwrap()
            .encoding
            .name(),
        "windows-1252"
    );

    // A complete UTF-8 prefix with a complete trailing character is UTF-8 in
    // both modes.
    let mut complete = vec![b'a'; DETECT_WINDOW - 3];
    complete.extend_from_slice("中".as_bytes());
    assert_eq!(
        detect_prefix(&complete, true, true).unwrap().encoding,
        UTF_8
    );
    assert_eq!(
        detect_prefix(&complete, true, false).unwrap().encoding,
        UTF_8
    );
}

// ---------------------------------------------------------------------------
// Preview / source / cache / archive / offline through the real router
// ---------------------------------------------------------------------------

const GBK_MD: &str = "# 中文标题\n\n唯一正文标记\n";
const GBK_TXT: &str = "编码测试 GBK 文本\n";
const GBK_CSS: &str = "body::after { content: \"这是一个用于测试编码检测的中文句子，包含足够多的中文字符以便识别。\"; }\n";
const GBK_JSON: &str = "{\"名称\":\"中文名称测试\",\"说明\":\"这是一个用于编码检测的中文句子，包含足够多的中文字符。\",\"列表\":[\"中文一\",\"中文二\"]}\n";
const GBK_XML: &str = "<?xml version=\"1.0\" encoding=\"GBK\"?>\n<配置><名称>中文名称测试</名称><说明>这是一个用于编码检测的中文句子，包含足够多的中文字符，以便编码检测器能够正确识别。</说明></配置>\n";
const GBK_MDX: &str = "# 中文标题\n\n这是一个用于编码检测的中文段落，包含足够多的中文字符。\n";
const GBK_MF: &str =
    "Manifest-Version: 1.0\n名称: 中文\n说明: 这是一个用于编码检测的中文清单文件。\n";
const GBK_HTML: &str = "<!doctype html>\n<html><head><meta charset=\"gbk\"><title>GBK 页面</title></head><body><h1>中文标题</h1><p>中文内容</p></body></html>\n";
const GBK_XHTML: &str = "<?xml version=\"1.0\" encoding=\"gbk\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>XHTML 中文</title></head><body><p>中文内容</p></body></html>\n";

fn write_encoding_fixture(root: &std::path::Path) {
    write_file(root, "gbk.md", &gbk(GBK_MD));
    write_file(root, "gbk.txt", &gbk(GBK_TXT));
    write_file(root, "gbk.css", &gbk(GBK_CSS));
    write_file(root, "gbk.json", &gbk(GBK_JSON));
    write_file(root, "gbk.xml", &gbk(GBK_XML));
    write_file(root, "gbk.mdx", &gbk(GBK_MDX));
    write_file(root, "gbk.mf", &gbk(GBK_MF));
    write_file(root, "gbk.html", &gbk(GBK_HTML));
    write_file(root, "gbk.xhtml", &gbk(GBK_XHTML));
    write_file(
        root,
        "sjis.md",
        &sjis("# 日本語\n\n日本語のテキストです。\n"),
    );
    write_file(
        root,
        "utf16le.md",
        &utf16le_bom("# UTF-16 标题\n\n中文内容\n"),
    );
    write_file(
        root,
        "utf16le_invalid.txt",
        &[0xFF, 0xFE, 0x00, 0xD8, 0x6F, 0x00, 0x6B, 0x00],
    );
    write_file(root, "bom_invalid.md", b"\xEF\xBB\xBF# bad \xFF\xFE\n");
    write_file(
        root,
        "utf32le.md",
        &utf32le_bom("# UTF-32 标题\n\nUTF32唯一标记\n"),
    );
    write_file(root, "empty.txt", b"");
}

fn write_archive(path: &std::path::Path, entries: &[(&str, &[u8])]) {
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

#[tokio::test]
async fn preview_and_source_labels_line_counts_and_copy_charset() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_encoding_fixture(root);
    let app = main_app(root, 0);

    // Markdown preview: decoded body, "检测编码" chip, copy charset and line
    // count using split('\n').count() (3 newlines => 4 lines).
    let (status, _, body) = get(&app, "/gbk.md").await;
    assert_eq!(status, 200);
    let html = body_text(&body);
    assert!(html.contains("class=\"markdown-body\""), "{html}");
    assert!(html.contains("中文标题"), "{html}");
    assert!(html.contains("唯一正文标记"), "{html}");
    assert!(
        html.contains("class=\"island-meta-item doc-encoding"),
        "{html}"
    );
    assert!(
        html.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{html}"
    );
    assert!(html.contains("data-charset=\"GBK\""), "{html}");
    assert!(html.contains(">4 行</span>"), "{html}");
    assert!(!html.contains("手动编码"), "{html}");

    // Source view for the same Markdown decodes and labels identically.
    let (status, _, body) = get(&app, "/gbk.md?raw=1").await;
    assert_eq!(status, 200);
    let source = body_text(&body);
    assert!(
        source.contains("class=\"island-meta-item source-encoding"),
        "{source}"
    );
    assert!(
        source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{source}"
    );
    assert!(source.contains("data-charset=\"GBK\""), "{source}");
    assert!(source.contains(">4 行</span>"), "{source}");
    assert!(source.contains("唯一正文标记"), "{source}");
    assert!(!source.contains("class=\"markdown-body\""), "{source}");

    // GBK text source view.
    let (_, _, body) = get(&app, "/gbk.txt").await;
    let text = body_text(&body);
    assert!(
        text.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{text}"
    );
    assert!(text.contains("编码测试 GBK 文本"), "{text}");
    assert!(text.contains(">2 行</span>"), "{text}");
    assert!(text.contains("data-charset=\"GBK\""), "{text}");

    // Shift_JIS Markdown preview.
    let (_, _, body) = get(&app, "/sjis.md").await;
    let sjis_html = body_text(&body);
    assert!(
        sjis_html.contains("title=\"检测编码：Shift_JIS\">Shift_JIS</span>"),
        "{sjis_html}"
    );
    assert!(sjis_html.contains("日本語"), "{sjis_html}");
    assert!(
        sjis_html.contains("data-charset=\"Shift_JIS\""),
        "{sjis_html}"
    );

    // UTF-16LE BOM preview: label includes BOM, charset/copy value does not.
    let (_, _, body) = get(&app, "/utf16le.md").await;
    let utf16_html = body_text(&body);
    assert!(
        utf16_html.contains("title=\"检测编码：UTF-16LE BOM\">UTF-16LE BOM</span>"),
        "{utf16_html}"
    );
    assert!(
        utf16_html.contains("data-charset=\"UTF-16LE\""),
        "{utf16_html}"
    );
    assert!(utf16_html.contains("中文内容"), "{utf16_html}");
    assert!(utf16_html.contains(">4 行</span>"), "{utf16_html}");

    // BOM + invalid bytes and lone surrogate are labelled with replacements.
    let (_, _, body) = get(&app, "/bom_invalid.md").await;
    let bad_html = body_text(&body);
    assert!(
        bad_html.contains("title=\"检测编码：UTF-8 BOM（有替换）\">UTF-8 BOM（有替换）</span>"),
        "{bad_html}"
    );
    assert!(bad_html.contains("data-charset=\"UTF-8\""), "{bad_html}");
    assert!(bad_html.contains('\u{FFFD}'), "{bad_html}");
    assert!(bad_html.contains(">2 行</span>"), "{bad_html}");

    let (_, _, body) = get(&app, "/utf16le_invalid.txt").await;
    let bad16 = body_text(&body);
    assert!(
        bad16.contains("title=\"检测编码：UTF-16LE BOM（有替换）\">UTF-16LE BOM（有替换）</span>"),
        "{bad16}"
    );
    assert!(bad16.contains("data-charset=\"UTF-16LE\""), "{bad16}");

    // `.mdx` and `.mf` are source pages, not rendered Markdown, and still
    // decode/label the detected encoding.
    let (_, _, body) = get(&app, "/gbk.mdx").await;
    let mdx = body_text(&body);
    assert!(mdx.contains("title=\"检测编码：GBK\">GBK</span>"), "{mdx}");
    assert!(mdx.contains("class=\"source-wrap\""), "{mdx}");
    assert!(!mdx.contains("class=\"markdown-body\""), "{mdx}");
    assert!(mdx.contains("中文段落"), "{mdx}");
    assert!(mdx.contains(">4 行</span>"), "{mdx}");

    let (_, _, body) = get(&app, "/gbk.mf").await;
    let mf = body_text(&body);
    assert!(mf.contains("title=\"检测编码：GBK\">GBK</span>"), "{mf}");
    assert!(mf.contains("class=\"source-wrap\""), "{mf}");
    assert!(mf.contains("中文清单文件"), "{mf}");
    assert!(mf.contains(">4 行</span>"), "{mf}");

    // Empty text: UTF-8, one line from split('\n'), empty source body.
    let (_, _, body) = get(&app, "/empty.txt").await;
    let empty = body_text(&body);
    assert!(
        empty.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{empty}"
    );
    assert!(empty.contains(">1 行</span>"), "{empty}");

    // HTML/XHTML top-level stay raw: no charset forced, meta untouched.
    let raw_html = gbk(GBK_HTML);
    let (status, headers, body) = get(&app, "/gbk.html").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, raw_html);
    assert!(body_text(&body).contains("<meta charset=\"gbk\">"));

    let raw_xhtml = gbk(GBK_XHTML);
    let (_, headers, body) = get(&app, "/gbk.xhtml").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/xhtml+xml")
    );
    assert_eq!(body, raw_xhtml);

    // The source pages for HTML/XHTML decode with the detected encoding and
    // label it; the top-level raw bytes are not involved.
    let (_, _, body) = get(&app, "/gbk.html?raw=1").await;
    let html_source = body_text(&body);
    assert!(
        html_source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{html_source}"
    );
    assert!(
        html_source.contains("data-charset=\"GBK\""),
        "{html_source}"
    );
    assert!(html_source.contains("中文标题"), "{html_source}");
    assert!(html_source.contains("&lt;meta charset="), "{html_source}");
    let (_, _, body) = get(&app, "/gbk.xhtml?raw=1").await;
    let xhtml_source = body_text(&body);
    assert!(
        xhtml_source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{xhtml_source}"
    );
    assert!(xhtml_source.contains("中文内容"), "{xhtml_source}");

    // UTF-32 BOM Markdown falls back to binary immediately: no page shell, no
    // forced attachment on the inline response, raw bytes preserved.
    let raw_utf32 = utf32le_bom("# UTF-32 标题\n\nUTF32唯一标记\n");
    let (status, headers, body) = get(&app, "/utf32le.md").await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/octet-stream")
    );
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, raw_utf32);
    assert!(!body_text(&body).contains("markdown-body"));
}

#[tokio::test]
async fn search_decodes_content_links_html_raw_and_falls_back_for_utf32() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_encoding_fixture(root);
    write_archive(
        &root.join("bundle.zip"),
        &[
            ("gbk.md", &gbk("# 压缩包中文标题\n\n压缩包唯一正文标记\n")),
            ("gbk.txt", &gbk("压缩包中文文本内容\n")),
        ],
    );
    let app = main_app(root, 0);

    // Content search decodes GBK, UTF-16 and Shift_JIS through `decode`.
    let (status, _, body) = get(&app, &search_uri("中文")).await;
    assert_eq!(status, 200);
    let hits = body_text(&body);
    assert!(hits.contains("href=\"/gbk.md#L1\""), "{hits}");
    assert!(hits.contains("href=\"/utf16le.md#L3\""), "{hits}");
    assert!(!hits.contains("href=\"/gbk.txt#L1\""), "{hits}");
    assert!(hits.contains("href=\"/gbk.mdx#L1\""), "{hits}");
    assert!(hits.contains("href=\"/gbk.mf#L2\""), "{hits}");
    assert!(hits.contains("# 中文标题"), "{hits}");
    assert!(hits.contains("中文内容"), "{hits}");
    // HTML/XHTML hits use ?raw=1 so the browser opens the decoded source page.
    assert!(hits.contains("href=\"/gbk.html?raw=1#L2\""), "{hits}");
    assert!(hits.contains("href=\"/gbk.xhtml?raw=1#L2\""), "{hits}");
    assert!(!hits.contains("href=\"/gbk.html#L1\""), "{hits}");
    assert!(!hits.contains("href=\"/gbk.html?raw=1#L1\""), "{hits}");

    let (_, _, body) = get(&app, &search_uri("编码测试")).await;
    let gbk_hit = body_text(&body);
    assert!(gbk_hit.contains("href=\"/gbk.txt#L1\""), "{gbk_hit}");
    assert!(gbk_hit.contains("编码测试 GBK 文本"), "{gbk_hit}");

    let (_, _, body) = get(&app, &search_uri("日本語")).await;
    let sjis_hit = body_text(&body);
    assert!(sjis_hit.contains("href=\"/sjis.md#L1\""), "{sjis_hit}");
    assert!(sjis_hit.contains("日本語のテキストです。"), "{sjis_hit}");

    // UTF-32 content cannot be decoded, so the content marker finds nothing.
    let (_, _, body) = get(&app, &search_uri("UTF32唯一标记")).await;
    let marker = body_text(&body);
    assert!(marker.contains("没有找到相关内容"), "{marker}");
    assert!(!marker.contains("utf32le.md#L"), "{marker}");

    // A UTF-32 name hit is returned as a directory fallback carrying the
    // return-file, not as a content hit or direct line link.
    let (_, _, body) = get(&app, &search_uri("utf32le")).await;
    let fallback = body_text(&body);
    assert!(
        fallback.contains("data-return-file=\"utf32le.md\""),
        "{fallback}"
    );
    assert!(
        fallback.contains("class=\"result-head\" href=\"/\""),
        "{fallback}"
    );
    assert!(fallback.contains("data-match=\"name\""), "{fallback}");
    assert!(!fallback.contains("href=\"/utf32le.md#L"), "{fallback}");

    // Archive-internal content is not searched, while the archive file name
    // itself is a normal name hit.
    let (_, _, body) = get(&app, &search_uri("压缩包唯一正文标记")).await;
    let archive_content = body_text(&body);
    assert!(
        archive_content.contains("没有找到相关内容"),
        "{archive_content}"
    );
    let (_, _, body) = get(&app, &search_uri("bundle")).await;
    let archive_name = body_text(&body);
    assert!(
        archive_name.contains("href=\"/bundle.zip\""),
        "{archive_name}"
    );
    assert!(
        !archive_name.contains("压缩包唯一正文标记"),
        "{archive_name}"
    );
}

#[tokio::test]
async fn search_skips_over_limit_content_but_keeps_file_names() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_encoding_fixture(root);
    let app = main_app(root, 8);

    let (_, _, body) = get(&app, &search_uri("编码测试")).await;
    let over = body_text(&body);
    assert!(over.contains("没有找到相关内容"), "{over}");
    assert!(!over.contains("#L1"), "{over}");

    let (_, _, body) = get(&app, &search_uri("gbk")).await;
    let names = body_text(&body);
    assert!(names.contains("data-match=\"name\""), "{names}");
    assert!(names.contains("href=\"/gbk.md\""), "{names}");
    assert!(names.contains("data-hits=\"1\""), "{names}");
    assert!(!names.contains("href=\"/gbk.md#L"), "{names}");
}

#[tokio::test]
async fn render_cache_invalidates_on_mtime_and_size() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let cache_path = root.join("cache.md");
    let gbk_bytes = gbk("# 缓存中文标题\n\n这是一个用于缓存测试的中文段落，缓存唯一标记一。\n");
    let size = gbk_bytes.len();
    write_file(root, "cache.md", &gbk_bytes);
    set_mtime(&cache_path, 1_700_000_000);
    let app = main_app(root, 0);

    let (_, _, body) = get(&app, "/cache.md").await;
    let first = body_text(&body);
    assert!(
        first.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{first}"
    );
    assert!(first.contains("缓存唯一标记一"), "{first}");
    assert!(!first.contains("缓存唯一标记二"), "{first}");

    // Same size, different mtime: the cache entry must be invalidated.
    let mut second_content = String::from("# cache\n\n缓存唯一标记二\n");
    second_content.push_str(&"x".repeat(size - second_content.len()));
    let second_bytes = second_content.into_bytes();
    assert_eq!(second_bytes.len(), size);
    write_file(root, "cache.md", &second_bytes);
    set_mtime(&cache_path, 1_700_000_010);
    let (_, _, body) = get(&app, "/cache.md").await;
    let second = body_text(&body);
    assert!(
        second.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{second}"
    );
    assert!(second.contains("缓存唯一标记二"), "{second}");
    assert!(!second.contains("缓存唯一标记一"), "{second}");

    // Different size, same mtime as the cached entry: size invalidates too.
    let mut third_content = String::from("# cache\n\n缓存唯一标记三\n");
    third_content.push_str(&"y".repeat(size + 5 - third_content.len()));
    assert_eq!(third_content.len(), size + 5);
    write_file(root, "cache.md", third_content.as_bytes());
    set_mtime(&cache_path, 1_700_000_010);
    let (_, _, body) = get(&app, "/cache.md").await;
    let third = body_text(&body);
    assert!(third.contains("缓存唯一标记三"), "{third}");
    assert!(!third.contains("缓存唯一标记二"), "{third}");
}

#[cfg(unix)]
#[tokio::test]
async fn render_cache_keeps_relative_links_for_symlink_aliases() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_file(root, "sub/pic.md", b"# pic\n\n![p](pic.png)\n");
    write_file(root, "sub/pic.png", b"png");
    symlink(root.join("sub/pic.md"), root.join("alias.md")).unwrap();
    let app = main_app(root, 0);

    // Prime the cache through the real path, then read through the alias.
    let (_, _, body) = get(&app, "/sub/pic.md").await;
    let direct = body_text(&body);
    assert!(direct.contains("src=\"/sub/pic.png\""), "{direct}");
    assert!(
        direct.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{direct}"
    );

    let (status, _, body) = get(&app, "/alias.md").await;
    assert_eq!(status, 200);
    let alias = body_text(&body);
    assert!(alias.contains("src=\"/pic.png\""), "{alias}");
    assert!(!alias.contains("src=\"/sub/pic.png\""), "{alias}");
    assert!(
        alias.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{alias}"
    );
}

#[tokio::test]
async fn markdown_over_limit_uses_lite_source_with_detected_label() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_encoding_fixture(root);
    let app = main_app(root, 8);

    // Oversized Markdown shows the lightweight source page (not the renderer,
    // not an attachment) with the detected encoding label and full line count.
    let (status, headers, body) = get(&app, "/gbk.md").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-disposition"), None);
    let html = body_text(&body);
    assert!(html.contains("data-source-lite=\"1\""), "{html}");
    assert!(!html.contains("class=\"markdown-body\""), "{html}");
    assert!(
        html.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{html}"
    );
    assert!(html.contains("唯一正文标记"), "{html}");
    assert!(html.contains(">4 行</span>"), "{html}");
    assert!(html.contains("轻量源码模式"), "{html}");
    assert!(!html.contains("/_assets/highlight.js"), "{html}");

    let (_, _, body) = get(&app, "/gbk.md?raw=1").await;
    let raw_source = body_text(&body);
    assert!(
        raw_source.contains("data-source-lite=\"1\""),
        "{raw_source}"
    );
    assert!(
        raw_source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{raw_source}"
    );

    // Explicit download bypasses the limit and keeps the GBK bytes/charset.
    let (status, headers, body) = get(&app, "/gbk.md?download=1").await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/markdown; charset=gbk")
    );
    assert_attachment(&headers);
    assert_eq!(body, gbk(GBK_MD));

    // Text/source types use lightweight source; HTML still renders top-level
    // raw, and only its source page is lightweight.
    let (_, _, body) = get(&app, "/gbk.txt").await;
    let txt = body_text(&body);
    assert!(txt.contains("data-source-lite=\"1\""), "{txt}");
    assert!(txt.contains("title=\"检测编码：GBK\">GBK</span>"), "{txt}");
    assert!(!txt.contains("class=\"markdown-body\""), "{txt}");

    let (_, _, body) = get(&app, "/gbk.css").await;
    let css = body_text(&body);
    assert!(css.contains("data-source-lite=\"1\""), "{css}");
    assert!(css.contains("title=\"检测编码：GBK\">GBK</span>"), "{css}");

    let (status, headers, body) = get(&app, "/gbk.html").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(body, gbk(GBK_HTML));
    let (_, _, body) = get(&app, "/gbk.html?raw=1").await;
    let html_source = body_text(&body);
    assert!(
        html_source.contains("data-source-lite=\"1\""),
        "{html_source}"
    );
    assert!(
        html_source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{html_source}"
    );

    let (_, _, body) = get(&app, "/gbk.mdx").await;
    let mdx = body_text(&body);
    assert!(mdx.contains("data-source-lite=\"1\""), "{mdx}");
    assert!(mdx.contains("title=\"检测编码：GBK\">GBK</span>"), "{mdx}");
    assert!(!mdx.contains("class=\"markdown-body\""), "{mdx}");
}

#[tokio::test]
async fn archive_text_preview_and_download_use_detected_encoding() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let zip_path = root.join("bundle.zip");
    write_archive(
        &zip_path,
        &[
            ("gbk.md", &gbk("# 压缩包中文标题\n\n压缩包唯一正文标记\n")),
            ("gbk.txt", &gbk("压缩包中文文本内容\n")),
            ("gbk.html", &gbk(GBK_HTML)),
        ],
    );
    let app = main_app(root, 0);

    let (status, _, body) = get(&app, "/bundle.zip/gbk.md").await;
    assert_eq!(status, 200);
    let md = body_text(&body);
    assert!(md.contains("class=\"markdown-body\""), "{md}");
    assert!(md.contains("title=\"检测编码：GBK\">GBK</span>"), "{md}");
    assert!(md.contains("压缩包唯一正文标记"), "{md}");

    let (_, _, body) = get(&app, "/bundle.zip/gbk.txt").await;
    let txt = body_text(&body);
    assert!(txt.contains("title=\"检测编码：GBK\">GBK</span>"), "{txt}");
    assert!(txt.contains("压缩包中文文本内容"), "{txt}");

    // HTML inside the archive keeps raw top-level semantics; source decodes.
    let (_, headers, body) = get(&app, "/bundle.zip/gbk.html").await;
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(body, gbk(GBK_HTML));
    let (_, _, body) = get(&app, "/bundle.zip/gbk.html?raw=1").await;
    let source = body_text(&body);
    assert!(
        source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{source}"
    );
    assert!(source.contains("中文标题"), "{source}");

    let (_, headers, body) = get(&app, "/bundle.zip/gbk.md?download=1").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/markdown; charset=gbk")
    );
    assert_attachment(&headers);
    assert_eq!(body, gbk("# 压缩包中文标题\n\n压缩包唯一正文标记\n"));

    let (_, headers, body) = get(&app, "/bundle.zip/gbk.html?download=1").await;
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_attachment(&headers);
    assert_eq!(body, gbk(GBK_HTML));
}

#[test]
fn offline_package_decodes_gbk_entry_links_html_and_css() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_file(
        root,
        "entry.md",
        "# Entry\n\n[GBK 文档](gbk.md)\n\n[GBK 页面](gbk.html)\n\n<link rel=\"stylesheet\" href=\"gbk.css\">\n"
            .as_bytes(),
    );
    write_file(
        root,
        "gbk-entry.md",
        &gbk(
            "# 离线入口中文标题\n\n这是一个离线导出中文段落，包含足够多的中文字符。\n\n[链接](gbk.md)\n",
        ),
    );
    write_file(root, "gbk.md", &gbk(GBK_MD));
    write_file(root, "gbk.html", &gbk(GBK_HTML));
    write_file(root, "gbk.css", &gbk(GBK_CSS));

    // linked GBK Markdown/HTML/CSS are decoded through `encoding::decode`
    // while the UTF-8 entry follows in-root links.
    let built = build_zip(root, "entry.md", "xcode", "light", "tide").unwrap();
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&built.temp).unwrap()).unwrap();
    let mut names: Vec<String> = archive
        .file_names()
        .map(|name| name.unwrap().to_string())
        .collect();
    names.sort();
    assert!(names.contains(&"index.html".to_string()), "{names:?}");
    assert!(names.contains(&"gbk.md.html".to_string()), "{names:?}");
    assert!(names.contains(&"gbk.html".to_string()), "{names:?}");
    assert!(names.contains(&"gbk.css".to_string()), "{names:?}");

    let mut decoded_md = String::new();
    archive
        .by_name("gbk.md.html")
        .unwrap()
        .read_to_string(&mut decoded_md)
        .unwrap();
    assert!(decoded_md.contains("中文标题"), "{decoded_md}");
    assert!(decoded_md.contains("唯一正文标记"), "{decoded_md}");
    assert!(!decoded_md.contains('\u{FFFD}'), "{decoded_md}");

    let mut decoded_html = String::new();
    archive
        .by_name("gbk.html")
        .unwrap()
        .read_to_string(&mut decoded_html)
        .unwrap();
    assert!(decoded_html.contains("中文标题"), "{decoded_html}");
    assert!(decoded_html.contains("中文内容"), "{decoded_html}");
    assert!(!decoded_html.contains('\u{FFFD}'), "{decoded_html}");

    let mut decoded_css = String::new();
    archive
        .by_name("gbk.css")
        .unwrap()
        .read_to_string(&mut decoded_css)
        .unwrap();
    assert!(decoded_css.contains("用于测试编码检测"), "{decoded_css}");
    assert!(!decoded_css.contains('\u{FFFD}'), "{decoded_css}");

    // The entry document itself may be GBK too.
    let built = build_zip(root, "gbk-entry.md", "xcode", "light", "tide").unwrap();
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&built.temp).unwrap()).unwrap();
    let mut decoded_entry = String::new();
    archive
        .by_name("index.html")
        .unwrap()
        .read_to_string(&mut decoded_entry)
        .unwrap();
    assert!(
        decoded_entry.contains("离线入口中文标题"),
        "{decoded_entry}"
    );
    assert!(!decoded_entry.contains('\u{FFFD}'), "{decoded_entry}");
}
