//! ENC-02: raw/download/subresource charset selection and binary
//! sniffing.
//!
//! MIME and charset helpers are private to the server, so these contract tests
//! drive the real `app` router and assert exact `Content-Type`
//! headers, attachment disposition and preserved bytes.

use std::io::Read as _;

use encoding_rs::GBK;

use super::support::*;

// ---------------------------------------------------------------------------
// Byte helpers and fixture
// ---------------------------------------------------------------------------

fn gbk(text: &str) -> Vec<u8> {
    GBK.encode(text).0.into_owned()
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

const GBK_MD: &str = "# 中文标题\n\n唯一正文标记\n";
const GBK_TXT: &str = "编码测试 GBK 文本\n";
const GBK_CSS: &str = "body::after { content: \"这是一个用于测试编码检测的中文句子，包含足够多的中文字符以便识别。\"; }\n";
const GBK_JS: &str =
    "window.msg = \"这是一个用于编码检测的中文脚本句子，包含足够多的中文字符。\";\n";
const GBK_JSON: &str = "{\"名称\":\"中文名称测试\",\"说明\":\"这是一个用于编码检测的中文句子，包含足够多的中文字符。\",\"列表\":[\"中文一\",\"中文二\"]}\n";
const GBK_XML: &str = "<?xml version=\"1.0\" encoding=\"GBK\"?>\n<配置><名称>中文名称测试</名称><说明>这是一个用于编码检测的中文句子，包含足够多的中文字符，以便编码检测器能够正确识别。</说明></配置>\n";
const GBK_HTML: &str = "<!doctype html>\n<html><head><meta charset=\"gbk\"><title>GBK 页面</title></head><body><h1>中文标题</h1><p>中文内容</p></body></html>\n";
const GBK_XHTML: &str = "<?xml version=\"1.0\" encoding=\"gbk\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>XHTML 中文</title></head><body><p>中文内容</p></body></html>\n";
const GBK_XHT: &str = "<?xml version=\"1.0\" encoding=\"gbk\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>XHT 中文内容</p></body></html>\n";
const GBK_MF: &str =
    "Manifest-Version: 1.0\n名称: 中文\n说明: 这是一个用于编码检测的中文清单文件。\n";

fn write_base_fixture(root: &std::path::Path) {
    write_file(root, "gbk.md", &gbk(GBK_MD));
    write_file(root, "gbk.txt", &gbk(GBK_TXT));
    write_file(root, "gbk.css", &gbk(GBK_CSS));
    write_file(root, "gbk.js", &gbk(GBK_JS));
    write_file(root, "gbk.json", &gbk(GBK_JSON));
    write_file(root, "gbk.xml", &gbk(GBK_XML));
    write_file(root, "gbk.html", &gbk(GBK_HTML));
    write_file(root, "gbk.xhtml", &gbk(GBK_XHTML));
    write_file(root, "gbk.xht", &gbk(GBK_XHT));
    write_file(root, "gbk.mf", &gbk(GBK_MF));
    write_file(root, "utf16le.txt", &utf16le_bom("UTF-16LE 文本\n"));
    write_file(root, "utf16be.txt", &utf16be_bom("UTF-16BE 文本\n"));
    write_file(root, "utf32le.txt", &utf32le_bom("UTF-32 文本\n"));
    write_file(root, "utf32be.txt", &utf32be_bom("UTF-32BE 文本\n"));
    write_file(root, "utf32le.css", &utf32le_bom("body { color: red; }\n"));
    write_file(root, "utf32le.md", &utf32le_bom("# UTF-32 标题\n"));

    // Extensionless sniffing samples (512-byte NUL boundary and friends).
    write_file(root, "noext_empty", b"");
    write_file(
        root,
        "noext_text",
        "这是无扩展名的中文文本\n第二行中文\n".as_bytes(),
    );
    write_file(root, "noext_gbk", &gbk("这是一个无扩展名的中文文本\n"));
    let mut nul_at_0 = vec![0u8; 64];
    nul_at_0[1..].fill(0xFF);
    write_file(root, "noext_nul_at_0", &nul_at_0);
    let mut nul_at_511 = vec![b'A'; 612];
    nul_at_511[511] = 0;
    write_file(root, "noext_nul_at_511", &nul_at_511);
    let mut nul_at_512 = vec![b'A'; 613];
    nul_at_512[512] = 0;
    write_file(root, "noext_nul_at_512", &nul_at_512);
    let mut nul_at_5000 = vec![b'A'; 5101];
    nul_at_5000[5000] = 0;
    write_file(root, "noext_nul_at_5000", &nul_at_5000);
    let mut random_like: Vec<u8> = (0..4096)
        .map(|index| ((index * 37 + 11) % 251) as u8)
        .collect();
    random_like[100] = 0;
    write_file(root, "noext_random", &random_like);
    write_file(root, "noext_utf16", &utf16le_bom("UTF-16 无扩展名\n"));
    write_file(root, "noext_utf32", &utf32le_bom("UTF-32 无扩展名\n"));
    // Extensionless copies of the binary samples: NUL sniffing separates
    // ELF/Mach-O/PNG from the extensionless PDF (whose first 512 bytes have no
    // NUL and therefore look like text).
    let mut noext_elf = b"\x7fELF\x02\x01\x01\x00".to_vec();
    noext_elf.extend_from_slice(&[0u8; 24]);
    write_file(root, "noext_elf", &noext_elf);
    let mut noext_macho = b"\xcf\xfa\xed\xfe\x07\x00\x00\x00".to_vec();
    noext_macho.extend_from_slice(&[0u8; 24]);
    write_file(root, "noext_macho", &noext_macho);
    let mut noext_png = b"\x89PNG\r\n\x1a\n".to_vec();
    noext_png.extend_from_slice(&[0u8; 32]);
    write_file(root, "noext_png", &noext_png);
    let noext_pdf = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n".to_vec();
    write_file(root, "noext_pdf", &noext_pdf);

    // Known/unknown extensions and manifest variants.
    write_file(root, "manifest.mf", &gbk(GBK_MF));
    write_file(root, "mf_utf16.mf", &utf16le_bom("MF UTF16 文本\n"));
    write_file(root, "mf_utf32.mf", &utf32le_bom("MF UTF32\n"));
    write_file(
        root,
        "sample.manifests",
        b"Manifest-Version: 1.0\nName: sample manifests text\n",
    );
    write_file(
        root,
        "manifests_utf16.manifests",
        &utf16le_bom("Manifest UTF16\n"),
    );
    write_file(
        root,
        "manifests_bin.manifests",
        b"Manifest\x00binary\x01\x02",
    );
    write_file(
        root,
        "unknown_text.unknown",
        b"plain unknown extension text\n",
    );
    write_file(root, "unknown_bin.unknown", b"\x00\x01\x02\x03binary");
    write_file(root, "blob.bin", b"\x00\x01\x02\x03\x04\x05\x06\x07");

    // Named binary and media samples.
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    png.extend_from_slice(&[0u8; 32]);
    write_file(root, "image.png", &png);
    let mut pdf = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    pdf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
    write_file(root, "document.pdf", &pdf);
    let mut elf = b"\x7fELF\x02\x01\x01\x00".to_vec();
    elf.extend_from_slice(&[0u8; 24]);
    write_file(root, "fake.elf", &elf);
    let mut macho = b"\xcf\xfa\xed\xfe\x07\x00\x00\x00".to_vec();
    macho.extend_from_slice(&[0u8; 24]);
    write_file(root, "fake.macho", &macho);
    write_file(
        root,
        "icon.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><text>中文</text></svg>\n".as_bytes(),
    );
}

fn write_large_fixture(root: &std::path::Path) {
    // 64 KiB ASCII prefix followed by GBK text: streaming charset sees only
    // the ASCII prefix while full-file source detection finds GBK.
    let mut late_gbk = vec![b'a'; 64 * 1024];
    late_gbk.extend_from_slice(&gbk("中文\n"));
    write_file(root, "late-gbk.txt", &late_gbk);

    // A UTF-8 character straddles the 64 KiB read window.
    let mut boundary = vec![b'a'; 64 * 1024 - 1];
    boundary.extend_from_slice("中".as_bytes());
    boundary.push(b'\n');
    write_file(root, "boundary-utf8.css", &boundary);

    // GBK text from the start, larger than one detection window. chardetng
    // needs a semantically rich sample to stay on GBK at this size.
    let css = gbk(GBK_CSS);
    let large_sample =
        gbk("名称: 中文名称测试\n说明: 这是一个用于编码检测的中文句子，包含足够多的中文字符。\n");
    let mut large_gbk = Vec::new();
    while large_gbk.len() < 70_000 {
        large_gbk.extend_from_slice(&large_sample);
    }
    write_file(root, "large-gbk.css", &large_gbk);

    // UTF-16LE BOM file larger than one detection window.
    let mut large_utf16 = vec![0xFF, 0xFE];
    let units: Vec<u16> = "中文文本\n".encode_utf16().collect();
    while large_utf16.len() < 70_000 {
        for unit in &units {
            large_utf16.extend_from_slice(&unit.to_le_bytes());
        }
    }
    write_file(root, "large-utf16.txt", &large_utf16);

    // Large subresources for --max-preview checks (all > 1024 bytes).
    let mut big_css = Vec::new();
    while big_css.len() < 5_000 {
        big_css.extend_from_slice(&css);
    }
    write_file(root, "big.css", &big_css);

    let js = gbk(GBK_JS);
    let mut big_js = Vec::new();
    while big_js.len() < 5_000 {
        big_js.extend_from_slice(&js);
    }
    write_file(root, "big.js", &big_js);

    let mut big_json = String::from("{\"name\":\"中文名称\"");
    while big_json.len() < 5_000 {
        big_json
            .push_str(",\"备注\":\"这是一个用于编码检测的中文句子，包含足够多的中文字符以便识别\"");
    }
    big_json.push_str("}\n");
    write_file(root, "big.json", &gbk(&big_json));

    let mut big_md = String::new();
    while big_md.len() < 5_000 {
        big_md.push_str(
            "# 大文件中文标题\n\n这是一个用于编码检测的中文段落，包含足够多的中文字符。\n\n",
        );
    }
    write_file(root, "big.md", &gbk(&big_md));

    let mut big_txt = String::new();
    while big_txt.len() < 5_000 {
        big_txt.push_str("这是一个用于编码检测的中文文本行，包含足够多的中文字符。\n");
    }
    write_file(root, "big.txt", &gbk(&big_txt));

    let mut big_html = String::from(
        "<!doctype html>\n<html><head><meta charset=\"gbk\"><title>大页面</title></head><body>",
    );
    while big_html.len() < 5_000 {
        big_html.push_str("<p>这是一个用于编码检测的中文段落，包含足够多的中文字符。</p>");
    }
    big_html.push_str("</body></html>\n");
    write_file(root, "big.html", &gbk(&big_html));

    let mut big_png = b"\x89PNG\r\n\x1a\n".to_vec();
    for index in 0..6000u32 {
        big_png.push((index % 251) as u8);
    }
    write_file(root, "big.png", &big_png);
}

const NAV: &[(&str, &str)] = &[
    ("Accept", "text/html,application/xhtml+xml"),
    ("Sec-Fetch-Mode", "navigate"),
    ("Sec-Fetch-Dest", "document"),
];

async fn nav(
    app: &axum::Router,
    uri: &str,
) -> (axum::http::StatusCode, axum::http::HeaderMap, Vec<u8>) {
    get_with(app, uri, NAV).await
}

fn assert_no_charset(headers: &axum::http::HeaderMap, expected_type: &str, label: &str) {
    assert_eq!(
        header(headers, "content-type"),
        Some(expected_type),
        "{label}"
    );
    assert!(
        !header(headers, "content-type")
            .unwrap_or_default()
            .contains("charset"),
        "{label}"
    );
}

// ---------------------------------------------------------------------------
// Downloads, subresources and Accept/Sec-Fetch splits
// ---------------------------------------------------------------------------

#[tokio::test]
async fn gbk_downloads_and_subresources_use_detected_charset() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    let app = main_app(root, 0);

    let raw_md = gbk(GBK_MD);
    let raw_txt = gbk(GBK_TXT);
    let raw_css = gbk(GBK_CSS);
    let raw_js = gbk(GBK_JS);
    let raw_json = gbk(GBK_JSON);
    let raw_xml = gbk(GBK_XML);
    let raw_mf = gbk(GBK_MF);
    let raw_utf16le = utf16le_bom("UTF-16LE 文本\n");
    let raw_utf16be = utf16be_bom("UTF-16BE 文本\n");

    // Explicit downloads use `classify` MIME: CSS/JS downgrade to text/plain,
    // JSON/XML keep structure, Markdown keeps text/markdown, all with the
    // detected charset lower-cased.
    for (url, expected_type, raw, label) in [
        (
            "/gbk.md?download=1",
            "text/markdown; charset=gbk",
            raw_md.as_slice(),
            "md",
        ),
        (
            "/gbk.txt?download=1",
            "text/plain; charset=gbk",
            raw_txt.as_slice(),
            "txt",
        ),
        (
            "/gbk.css?download=1",
            "text/plain; charset=gbk",
            raw_css.as_slice(),
            "css",
        ),
        (
            "/gbk.js?download=1",
            "text/plain; charset=gbk",
            raw_js.as_slice(),
            "js",
        ),
        (
            "/gbk.json?download=1",
            "application/json; charset=gbk",
            raw_json.as_slice(),
            "json",
        ),
        (
            "/gbk.xml?download=1",
            "application/xml; charset=gbk",
            raw_xml.as_slice(),
            "xml",
        ),
        (
            "/gbk.mf?download=1",
            "text/plain; charset=gbk",
            raw_mf.as_slice(),
            "mf",
        ),
        (
            "/utf16le.txt?download=1",
            "text/plain; charset=utf-16le",
            raw_utf16le.as_slice(),
            "utf16le",
        ),
        (
            "/utf16be.txt?download=1",
            "text/plain; charset=utf-16be",
            raw_utf16be.as_slice(),
            "utf16be",
        ),
    ] {
        let (status, headers, body) = get_with(&app, url, &[("Accept", "*/*")]).await;
        assert_eq!(status, 200, "{label}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(expected_type),
            "{label}"
        );
        assert_attachment(&headers);
        assert_eq!(body, raw, "{label} download keeps raw bytes");
    }

    // Subresources use real asset MIME + detected charset and are not
    // attachments. Both Sec-Fetch-Dest and the legacy `Accept: */*` shape take
    // this branch for CSS/JS/JSON/XML.
    for (url, dest, expected_type, raw, label) in [
        (
            "/gbk.css",
            "style",
            "text/css; charset=gbk",
            raw_css.as_slice(),
            "css style",
        ),
        (
            "/gbk.css",
            "",
            "text/css; charset=gbk",
            raw_css.as_slice(),
            "css wildcard",
        ),
        (
            "/gbk.js",
            "script",
            "text/javascript; charset=gbk",
            raw_js.as_slice(),
            "js script",
        ),
        (
            "/gbk.js",
            "",
            "text/javascript; charset=gbk",
            raw_js.as_slice(),
            "js wildcard",
        ),
        (
            "/gbk.json",
            "fetch",
            "application/json; charset=gbk",
            raw_json.as_slice(),
            "json fetch",
        ),
        (
            "/gbk.json",
            "",
            "application/json; charset=gbk",
            raw_json.as_slice(),
            "json wildcard",
        ),
        (
            "/gbk.xml",
            "fetch",
            "application/xml; charset=gbk",
            raw_xml.as_slice(),
            "xml fetch",
        ),
        (
            "/gbk.xml",
            "",
            "application/xml; charset=gbk",
            raw_xml.as_slice(),
            "xml wildcard",
        ),
        (
            "/gbk.md",
            "fetch",
            "text/markdown; charset=gbk",
            raw_md.as_slice(),
            "md fetch",
        ),
        (
            "/gbk.txt",
            "style",
            "text/plain; charset=gbk",
            raw_txt.as_slice(),
            "txt style",
        ),
        (
            "/gbk.mf",
            "fetch",
            "text/plain; charset=gbk",
            raw_mf.as_slice(),
            "mf fetch",
        ),
        (
            "/utf16le.txt",
            "fetch",
            "text/plain; charset=utf-16le",
            raw_utf16le.as_slice(),
            "utf16 fetch",
        ),
    ] {
        let headers_in: Vec<(&str, &str)> = if dest.is_empty() {
            vec![("Accept", "*/*")]
        } else {
            vec![("Accept", "*/*"), ("Sec-Fetch-Dest", dest)]
        };
        let (status, headers, body) = get_with(&app, url, &headers_in).await;
        assert_eq!(status, 200, "{label}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(expected_type),
            "{label}"
        );
        assert_eq!(header(&headers, "content-disposition"), None, "{label}");
        assert_eq!(body, raw, "{label} raw bytes");
    }

    // `?download=1` wins over the subresource branch.
    let (status, headers, body) = get_with(
        &app,
        "/gbk.css?download=1",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "style")],
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    assert_attachment(&headers);
    assert_eq!(body, raw_css);

    // Accept/Fetch-Metadata splits: `.md` and `.txt` stay navigations under
    // `*/*`; `.css` stays a navigation under `Accept: text/html` and with an
    // explicit `Sec-Fetch-Dest: document`, even when `Accept: text/css` is sent.
    let (status, headers, body) = get_with(&app, "/gbk.md", &[("Accept", "*/*")]).await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("class=\"markdown-body\""));

    let (status, headers, body) = get_with(&app, "/gbk.txt", &[("Accept", "*/*")]).await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("class=\"source-wrap\""));

    let (status, headers, body) = get_with(&app, "/gbk.css", &[("Accept", "text/html")]).await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("class=\"source-wrap\""));

    let (status, headers, body) = get_with(
        &app,
        "/gbk.css",
        &[("Accept", "text/css"), ("Sec-Fetch-Dest", "document")],
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("class=\"source-wrap\""));

    // A txt file requested with an explicit CSS Accept is a subresource.
    let (status, headers, body) = get_with(&app, "/gbk.txt", &[("Accept", "text/css")]).await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    assert_eq!(body, raw_txt);

    // HTML never enters the raw subresource branch: a script/iframe request
    // still gets raw top-level HTML, without charset.
    for dest in ["script", "iframe"] {
        let (status, headers, body) = get_with(
            &app,
            "/gbk.html",
            &[("Accept", "*/*"), ("Sec-Fetch-Dest", dest)],
        )
        .await;
        assert_eq!(status, 200, "{dest}");
        assert_no_charset(&headers, "text/html", dest);
        assert_eq!(body, gbk(GBK_HTML));
    }
}

// ---------------------------------------------------------------------------
// HTML/XHTML top-level documents
// ---------------------------------------------------------------------------

#[tokio::test]
async fn html_and_xhtml_never_force_charset_on_the_main_origin() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    let app = main_app(root, 0);

    let raw_html = gbk(GBK_HTML);
    let raw_xhtml = gbk(GBK_XHTML);
    let raw_xht = gbk(GBK_XHT);

    // Top-level documents are raw bytes with no charset, no shell and
    // the original `<meta charset="gbk">` / XML declaration.
    let (status, headers, body) = nav(&app, "/gbk.html").await;
    assert_eq!(status, 200);
    assert_no_charset(&headers, "text/html", "main html");
    assert_eq!(body, raw_html);
    assert!(body_text(&body).contains("<meta charset=\"gbk\">"));

    for (path, expected, raw) in [
        ("/gbk.xhtml", "application/xhtml+xml", raw_xhtml.as_slice()),
        ("/gbk.xht", "application/xhtml+xml", raw_xht.as_slice()),
    ] {
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, expected, path);
        assert_eq!(body, raw, "{path}");
    }

    // Downloads keep the raw bytes, drop charset, and do not add CSP.
    for (path, expected, raw) in [
        ("/gbk.html?download=1", "text/html", raw_html.as_slice()),
        (
            "/gbk.xhtml?download=1",
            "application/xhtml+xml",
            raw_xhtml.as_slice(),
        ),
    ] {
        let (status, headers, body) = get_with(&app, path, &[("Accept", "text/html")]).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, expected, path);
        assert_attachment(&headers);
        assert_eq!(header(&headers, "content-security-policy"), None, "{path}");
        assert_eq!(body, raw, "{path}");
    }

    // Source pages decode and label the detected encoding.
    let (_, _, body) = nav(&app, "/gbk.html?raw=1").await;
    let source_html = body_text(&body);
    assert!(
        source_html.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{source_html}"
    );
    assert!(source_html.contains("中文标题"), "{source_html}");
    let (_, _, body) = nav(&app, "/gbk.xhtml?raw=1").await;
    let source_xhtml = body_text(&body);
    assert!(
        source_xhtml.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{source_xhtml}"
    );
    assert!(source_xhtml.contains("中文内容"), "{source_xhtml}");

    // HTML top-level is compressible while keeping the charset-free MIME and
    // the exact original bytes after decompression.
    let (status, headers, body) = get_with(
        &app,
        "/gbk.html",
        &[
            ("Accept", "text/html"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Accept-Encoding", "gzip"),
        ],
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_no_charset(&headers, "text/html", "gzip html");
    let mut decoder = flate2::read::GzDecoder::new(&body[..]);
    let mut decoded = Vec::new();
    decoder.read_to_end(&mut decoded).unwrap();
    assert_eq!(decoded, raw_html);
}

// ---------------------------------------------------------------------------
// Streaming charset window
// ---------------------------------------------------------------------------

#[tokio::test]
async fn streaming_charset_reads_only_the_first_window_and_trims_a_cut_tail() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    write_large_fixture(root);
    let app = main_app(root, 0);

    // 64 KiB ASCII prefix + GBK tail: downloads/subresources sample only the
    // first 64 KiB and call it UTF-8, while the source page (full file decode
    // with sampling around the first non-ASCII byte) labels GBK.
    let late_gbk = std::fs::read(root.join("late-gbk.txt")).unwrap();
    let (_, headers, body) = get_with(&app, "/late-gbk.txt?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_attachment(&headers);
    assert_eq!(body, late_gbk);
    let (_, headers, _) = get_with(
        &app,
        "/late-gbk.txt",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "fetch")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    let (_, _, body) = nav(&app, "/late-gbk.txt").await;
    let late_html = body_text(&body);
    assert!(
        late_html.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{late_html}"
    );
    assert!(late_html.contains("中文"), "{late_html}");

    // UTF-8 character cut at the 64 KiB boundary: the incomplete tail is
    // trimmed before validation, so CSS/TXT report utf-8 (not windows-1252).
    let boundary = std::fs::read(root.join("boundary-utf8.css")).unwrap();
    let (_, headers, body) = get_with(
        &app,
        "/boundary-utf8.css",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "style")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(body, boundary);
    let (_, headers, _) =
        get_with(&app, "/boundary-utf8.css?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    let (_, _, body) = nav(&app, "/boundary-utf8.css").await;
    let boundary_html = body_text(&body);
    assert!(
        boundary_html.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{boundary_html}"
    );

    // GBK from the start and larger than one window still reports gbk.
    let large_gbk = std::fs::read(root.join("large-gbk.css")).unwrap();
    let (_, headers, body) = get_with(
        &app,
        "/large-gbk.css",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "style")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=gbk")
    );
    assert_eq!(body, large_gbk);
    let (_, headers, _) = get_with(&app, "/large-gbk.css?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    let (_, _, body) = nav(&app, "/large-gbk.css").await;
    let large_html = body_text(&body);
    assert!(
        large_html.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{large_html}"
    );

    // UTF-16LE BOM larger than one window: BOM in the prefix selects utf-16le.
    let large_utf16 = std::fs::read(root.join("large-utf16.txt")).unwrap();
    let (_, headers, body) =
        get_with(&app, "/large-utf16.txt?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-16le")
    );
    assert_eq!(body, large_utf16);
    let (_, headers, body) = get_with(
        &app,
        "/large-utf16.txt",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "fetch")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-16le")
    );
    assert_eq!(body, large_utf16);
    let (_, _, body) = nav(&app, "/large-utf16.txt").await;
    let utf16_html = body_text(&body);
    assert!(
        utf16_html.contains("title=\"检测编码：UTF-16LE BOM\">UTF-16LE BOM</span>"),
        "{utf16_html}"
    );
}

// ---------------------------------------------------------------------------
// --max-preview does not limit subresources or media
// ---------------------------------------------------------------------------

#[tokio::test]
async fn max_preview_does_not_limit_subresources() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    write_large_fixture(root);
    let app = main_app(root, 1024);

    let big_css = std::fs::read(root.join("big.css")).unwrap();
    let big_js = std::fs::read(root.join("big.js")).unwrap();
    let big_json = std::fs::read(root.join("big.json")).unwrap();
    let big_md = std::fs::read(root.join("big.md")).unwrap();
    let big_txt = std::fs::read(root.join("big.txt")).unwrap();
    let big_html = std::fs::read(root.join("big.html")).unwrap();
    let big_png = std::fs::read(root.join("big.png")).unwrap();
    assert!(big_css.len() > 1024 && big_js.len() > 1024 && big_json.len() > 1024);
    assert!(big_md.len() > 1024 && big_txt.len() > 1024 && big_html.len() > 1024);

    // Subresources above the preview limit are delivered in full, raw and
    // without an attachment.
    for (path, dest, expected, raw, label) in [
        (
            "/big.css",
            "style",
            "text/css; charset=gbk",
            big_css.as_slice(),
            "big css",
        ),
        (
            "/big.js",
            "script",
            "text/javascript; charset=gbk",
            big_js.as_slice(),
            "big js",
        ),
        (
            "/big.json",
            "fetch",
            "application/json; charset=gbk",
            big_json.as_slice(),
            "big json",
        ),
        (
            "/big.md",
            "fetch",
            "text/markdown; charset=gbk",
            big_md.as_slice(),
            "big md",
        ),
        (
            "/big.txt",
            "fetch",
            "text/plain; charset=gbk",
            big_txt.as_slice(),
            "big txt",
        ),
    ] {
        let (status, headers, body) =
            get_with(&app, path, &[("Accept", "*/*"), ("Sec-Fetch-Dest", dest)]).await;
        assert_eq!(status, 200, "{label}");
        assert_eq!(header(&headers, "content-type"), Some(expected), "{label}");
        assert_eq!(header(&headers, "content-disposition"), None, "{label}");
        assert_eq!(body, raw, "{label}");
    }

    // Images are native media: full bytes inline even above the limit.
    let (status, headers, body) = nav(&app, "/big.png").await;
    assert_eq!(status, 200);
    assert_no_charset(&headers, "image/png", "big png");
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(body, big_png);

    // Direct navigations become lightweight source pages with the label.
    for (path, marker, label) in [
        ("/big.css", "轻量源码模式", "big css nav"),
        ("/big.js", "轻量源码模式", "big js nav"),
        ("/big.json", "轻量源码模式", "big json nav"),
        ("/big.md", "轻量源码模式", "big md nav"),
        ("/big.txt", "轻量源码模式", "big txt nav"),
    ] {
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{label}");
        assert_eq!(header(&headers, "content-disposition"), None, "{label}");
        let html = body_text(&body);
        assert!(html.contains("data-source-lite=\"1\""), "{label}: {html}");
        assert!(html.contains(marker), "{label}: {html}");
        assert!(
            html.contains("title=\"检测编码：GBK\">GBK</span>"),
            "{label}: {html}"
        );
        assert!(!html.contains("class=\"markdown-body\""), "{label}: {html}");
    }

    // HTML top-level stays raw and complete; only its source page is lit.
    let (status, headers, body) = nav(&app, "/big.html").await;
    assert_eq!(status, 200);
    assert_no_charset(&headers, "text/html", "big html");
    assert_eq!(body, big_html);
    let (_, _, body) = nav(&app, "/big.html?raw=1").await;
    let html_source = body_text(&body);
    assert!(
        html_source.contains("data-source-lite=\"1\""),
        "{html_source}"
    );
    assert!(
        html_source.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{html_source}"
    );

    // Explicit download stays an attachment with the raw bytes and the
    // classify MIME (CSS/MD/PNG examples).
    for (path, expected, raw, label) in [
        (
            "/big.css?download=1",
            "text/plain; charset=gbk",
            big_css.as_slice(),
            "big css dl",
        ),
        (
            "/big.md?download=1",
            "text/markdown; charset=gbk",
            big_md.as_slice(),
            "big md dl",
        ),
        (
            "/big.png?download=1",
            "image/png",
            big_png.as_slice(),
            "big png dl",
        ),
    ] {
        let (status, headers, body) = get_with(&app, path, &[("Accept", "*/*")]).await;
        assert_eq!(status, 200, "{label}");
        assert_eq!(header(&headers, "content-type"), Some(expected), "{label}");
        assert_attachment(&headers);
        assert_eq!(body, raw, "{label}");
    }
}

// ---------------------------------------------------------------------------
// Extensionless and unknown-extension sniffing
// ---------------------------------------------------------------------------

#[tokio::test]
async fn extensionless_and_unknown_extension_sniffing_depends_on_nul_and_bom() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    let app = main_app(root, 0);

    // Empty, UTF-8 and GBK extensionless files are text/source pages.
    for (path, label, needle) in [
        ("/noext_empty", "UTF-8", ""),
        ("/noext_text", "UTF-8", "这是无扩展名的中文文本"),
        ("/noext_gbk", "GBK", "这是一个无扩展名的中文文本"),
    ] {
        let (status, _, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        let html = body_text(&body);
        assert!(html.contains("class=\"source-wrap\""), "{path}: {html}");
        assert!(
            html.contains(&format!("title=\"检测编码：{label}\">{label}</span>")),
            "{path}: {html}"
        );
        assert!(html.contains(needle), "{path}: {html}");
    }
    let (_, headers, body) = get_with(&app, "/noext_empty?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_attachment(&headers);
    assert!(body.is_empty());
    let (_, headers, _) = get_with(&app, "/noext_gbk?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    let (_, headers, body) = get_with(
        &app,
        "/noext_gbk",
        &[("Accept", "*/*"), ("Sec-Fetch-Dest", "fetch")],
    )
    .await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=gbk")
    );
    assert_eq!(body, gbk("这是一个无扩展名的中文文本\n"));

    // NUL at byte 0 or byte 511 (inside the first 512-byte sniff window) is
    // binary; NUL at byte 512 or 5000 is outside the window and stays text.
    for path in [
        "/noext_nul_at_0",
        "/noext_nul_at_511",
        "/noext_random",
        "/noext_elf",
        "/noext_macho",
        "/noext_png",
    ] {
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        assert_eq!(
            body,
            std::fs::read(root.join(path.trim_start_matches('/'))).unwrap(),
            "{path}"
        );
        let (_, headers, _) =
            get_with(&app, &format!("{path}?download=1"), &[("Accept", "*/*")]).await;
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_attachment(&headers);
    }
    for (path, raw_len) in [
        ("/noext_nul_at_512", 613usize),
        ("/noext_nul_at_5000", 5101usize),
    ] {
        let (status, _, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        let html = body_text(&body);
        assert!(html.contains("class=\"source-wrap\""), "{path}: {html}");
        assert!(
            html.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
            "{path}: {html}"
        );
        let (_, headers, body) =
            get_with(&app, &format!("{path}?download=1"), &[("Accept", "*/*")]).await;
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/plain; charset=utf-8")
        );
        assert_attachment(&headers);
        assert_eq!(body.len(), raw_len, "{path}");
    }

    // BOM handling for extensionless files is enabled: UTF-16 BOM is text and
    // decodes; UTF-32 BOM is binary.
    let (_, _, body) = nav(&app, "/noext_utf16").await;
    let utf16_html = body_text(&body);
    assert!(
        utf16_html.contains("title=\"检测编码：UTF-16LE BOM\">UTF-16LE BOM</span>"),
        "{utf16_html}"
    );
    assert!(utf16_html.contains("UTF-16 无扩展名"), "{utf16_html}");
    let (_, headers, _) = get_with(&app, "/noext_utf16?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-16le")
    );
    let (_, headers, body) = nav(&app, "/noext_utf32").await;
    assert_no_charset(&headers, "application/octet-stream", "noext utf32");
    assert_eq!(body, utf32le_bom("UTF-32 无扩展名\n"));

    // Extensionless PDF: `real.pdf` has no NUL in its first 512 bytes, so the
    // NUL-only sniff classifies it as text (source page, label UTF-8) while
    // the same bytes named `.pdf` are `application/pdf`.
    let pdf_bytes = std::fs::read(root.join("noext_pdf")).unwrap();
    let (status, headers, body) = nav(&app, "/noext_pdf").await;
    assert_eq!(status, 200);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    let pdf_page = body_text(&body);
    assert!(pdf_page.contains("class=\"source-wrap\""), "{pdf_page}");
    assert!(
        pdf_page.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{pdf_page}"
    );
    let (_, headers, body) = get_with(&app, "/noext_pdf?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_attachment(&headers);
    assert_eq!(body, pdf_bytes);

    // Unknown extensions are sniffed for NULs too (BOM allowance only for
    // extensionless files): UTF-8 text is text, NUL bytes and a UTF-16 BOM are
    // binary, and a UTF-32 BOM on a known text extension is binary as well.
    let (_, _, body) = nav(&app, "/sample.manifests").await;
    let manifests = body_text(&body);
    assert!(manifests.contains("class=\"source-wrap\""), "{manifests}");
    assert!(
        manifests.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{manifests}"
    );
    let (_, headers, _) =
        get_with(&app, "/sample.manifests?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );

    for path in [
        "/manifests_bin.manifests",
        "/manifests_utf16.manifests",
        "/unknown_bin.unknown",
        "/blob.bin",
    ] {
        let expected = std::fs::read(root.join(path.trim_start_matches('/'))).unwrap();
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        assert_eq!(body, expected, "{path}");
    }

    // `.mf` is a known text extension: it decodes a UTF-16 BOM and labels it,
    // while a UTF-32 BOM falls back to binary.
    let (_, _, body) = nav(&app, "/mf_utf16.mf").await;
    let mf_utf16 = body_text(&body);
    assert!(
        mf_utf16.contains("title=\"检测编码：UTF-16LE BOM\">UTF-16LE BOM</span>"),
        "{mf_utf16}"
    );
    assert!(mf_utf16.contains("MF UTF16 文本"), "{mf_utf16}");
    let (_, headers, _) = get_with(&app, "/mf_utf16.mf?download=1", &[("Accept", "*/*")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-16le")
    );
    let (_, _, body) = nav(&app, "/manifest.mf").await;
    let manifest_mf = body_text(&body);
    assert!(
        manifest_mf.contains("title=\"检测编码：GBK\">GBK</span>"),
        "{manifest_mf}"
    );
    assert!(manifest_mf.contains("中文清单文件"), "{manifest_mf}");
    let (_, headers, body) = nav(&app, "/mf_utf32.mf").await;
    assert_no_charset(&headers, "application/octet-stream", "mf utf32");
    assert_eq!(body, utf32le_bom("MF UTF32\n"));

    // Unknown extension without NUL is text; unknown extension with NUL is
    // binary octet-stream.
    let (_, _, body) = nav(&app, "/unknown_text.unknown").await;
    let unknown_text = body_text(&body);
    assert!(
        unknown_text.contains("class=\"source-wrap\""),
        "{unknown_text}"
    );
    assert!(
        unknown_text.contains("title=\"检测编码：UTF-8\">UTF-8</span>"),
        "{unknown_text}"
    );
    let (_, headers, _) = get_with(
        &app,
        "/unknown_bin.unknown?download=1",
        &[("Accept", "*/*")],
    )
    .await;
    assert_no_charset(&headers, "application/octet-stream", "unknown bin");
    assert_attachment(&headers);

    // Named binary/media formats keep their MIME and never get a charset.
    for (path, expected, body_len) in [
        ("/image.png", "image/png", 40usize),
        ("/document.pdf", "application/pdf", 57usize),
        ("/fake.elf", "application/octet-stream", 32usize),
        ("/fake.macho", "application/octet-stream", 32usize),
        ("/icon.svg", "image/svg+xml", 66usize),
    ] {
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, expected, path);
        assert_eq!(header(&headers, "content-disposition"), None, "{path}");
        assert_eq!(body.len(), body_len, "{path}");
        let (_, headers, _) =
            get_with(&app, &format!("{path}?download=1"), &[("Accept", "*/*")]).await;
        assert_no_charset(&headers, expected, path);
        assert_attachment(&headers);
    }
}

// ---------------------------------------------------------------------------
// UTF-32 binary fallback on the main origin
// ---------------------------------------------------------------------------

#[tokio::test]
async fn utf32_bom_files_are_binary_octet_stream_on_the_main_origin() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_base_fixture(root);
    let app = main_app(root, 0);

    let cases = [
        ("/utf32le.txt", utf32le_bom("UTF-32 文本\n")),
        ("/utf32be.txt", utf32be_bom("UTF-32BE 文本\n")),
        ("/utf32le.css", utf32le_bom("body { color: red; }\n")),
        ("/utf32le.md", utf32le_bom("# UTF-32 标题\n")),
    ];
    for (path, raw) in cases {
        // Main origin inline binary: octet-stream, bytes preserved, no page
        // shell and no forced attachment.
        let (status, headers, body) = nav(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_eq!(header(&headers, "content-disposition"), None, "main {path}");
        assert_eq!(body, raw, "main {path}");

        // Explicit download adds the attachment header only.
        let (_, headers, body) =
            get_with(&app, &format!("{path}?download=1"), &[("Accept", "*/*")]).await;
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_attachment(&headers);
        assert_eq!(body, raw, "download {path}");

        // A subresource request on the CSS/MD path stays binary.
        let (_, headers, body) = get_with(
            &app,
            path,
            &[("Accept", "*/*"), ("Sec-Fetch-Dest", "style")],
        )
        .await;
        assert_no_charset(&headers, "application/octet-stream", path);
        assert_eq!(body, raw, "subresource {path}");
    }
}
