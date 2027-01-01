//! ARC-01: archive kind detection, virtual paths, directory pages and downloads.

use super::support::*;

use std::fs;
use std::path::Path;

use axum::http::StatusCode;
use mirador::test_support::archive::{self, ArchiveKind};

const ZIP_CONTAINERS: [&str; 15] = [
    "zip", "jar", "war", "ear", "apk", "aar", "whl", "nupkg", "vsix", "xpi", "ipa", "aab", "epub",
    "cbz", "kmz",
];

#[test]
fn kind_detection_matrix_labels_and_alias_order() {
    for ext in ZIP_CONTAINERS {
        let name = format!("a.{ext}");
        assert_eq!(
            ArchiveKind::detect(Path::new(&name)),
            Some(ArchiveKind::Zip),
            "{name}"
        );
        assert_eq!(
            ArchiveKind::detect(Path::new(&name.to_uppercase())),
            Some(ArchiveKind::Zip),
            "upper {name}"
        );
    }
    for (name, kind, label) in [
        ("a.tar", ArchiveKind::Tar, "tar"),
        ("a.TAR", ArchiveKind::Tar, "tar"),
        ("a.tar.gz", ArchiveKind::TarGz, "tar.gz"),
        ("a.tgz", ArchiveKind::TarGz, "tar.gz"),
        ("a.TGZ", ArchiveKind::TarGz, "tar.gz"),
        ("a.tar.bz2", ArchiveKind::TarBz2, "tar.bz2"),
        ("a.tbz2", ArchiveKind::TarBz2, "tar.bz2"),
        ("a.tbz", ArchiveKind::TarBz2, "tar.bz2"),
        ("a.tar.xz", ArchiveKind::TarXz, "tar.xz"),
        ("a.txz", ArchiveKind::TarXz, "tar.xz"),
        ("a.7z", ArchiveKind::SevenZ, "7Z"),
        ("a.7Z", ArchiveKind::SevenZ, "7Z"),
    ] {
        assert_eq!(ArchiveKind::detect(Path::new(name)), Some(kind), "{name}");
        assert_eq!(kind.label(), label, "{name}");
    }
    // Tar aliases must win over the plain `.tar` suffix check.
    assert_eq!(
        ArchiveKind::detect(Path::new("x.tar.gz")),
        Some(ArchiveKind::TarGz)
    );
    assert_eq!(
        ArchiveKind::detect(Path::new("x.tar.bz2")),
        Some(ArchiveKind::TarBz2)
    );
    assert_eq!(
        ArchiveKind::detect(Path::new("x.tar.xz")),
        Some(ArchiveKind::TarXz)
    );
    for name in [
        "a.tar.zst",
        "a.tzst",
        "a.tar.zstd",
        "a.gz",
        "a.bz2",
        "a.xz",
        "a.zst",
        "a.rar",
        "a.cbr",
        "a.docx",
        "a.zipx",
        "a.txt",
        "a.zip.bak",
        "a.tar.gz.bak",
        "archive",
    ] {
        assert_eq!(
            ArchiveKind::detect(Path::new(name)),
            None,
            "{name} must stay an ordinary file"
        );
    }

    // Tar aliases normalize in labels; ZIP containers keep their own extension.
    assert_eq!(ArchiveKind::TarGz.label_for(Path::new("a.tgz")), "tar.gz");
    assert_eq!(
        ArchiveKind::TarBz2.label_for(Path::new("a.tbz2")),
        "tar.bz2"
    );
    assert_eq!(ArchiveKind::TarBz2.label_for(Path::new("a.tbz")), "tar.bz2");
    assert_eq!(ArchiveKind::TarXz.label_for(Path::new("a.txz")), "tar.xz");
    assert_eq!(ArchiveKind::Tar.label_for(Path::new("a.tar")), "tar");
    for (name, label) in [
        ("a.zip", "ZIP"),
        ("a.jar", "JAR"),
        ("a.epub", "EPUB"),
        ("a.cbz", "CBZ"),
        ("a.apk", "APK"),
        ("a.JAR", "JAR"),
    ] {
        assert_eq!(ArchiveKind::Zip.label_for(Path::new(name)), label, "{name}");
    }
}

#[tokio::test]
async fn detect_finds_the_first_real_archive_segment() {
    // AppState roots are canonicalized at boot; on Windows canonicalize adds
    // the `\\?\` prefix, so callers must pass a canonical root to detect().
    let root = fs::canonicalize(fixture_root("ARC-01")).unwrap();

    let request = archive::detect(&root, "sample.zip").await.unwrap();
    assert_eq!(request.archive_rel, "sample.zip");
    assert_eq!(request.entry_rel, "");
    assert_eq!(request.kind, ArchiveKind::Zip);
    assert_eq!(
        request.path,
        fs::canonicalize(root.join("sample.zip")).unwrap()
    );

    let request = archive::detect(&root, "sample.zip/docs/a.md")
        .await
        .unwrap();
    assert_eq!(request.archive_rel, "sample.zip");
    assert_eq!(request.entry_rel, "docs/a.md");

    let request = archive::detect(&root, "sample.zip/").await.unwrap();
    assert_eq!(request.entry_rel, "");

    for (rel, kind) in [
        ("alias.tgz", ArchiveKind::TarGz),
        ("alias.tbz2", ArchiveKind::TarBz2),
        ("alias.tbz", ArchiveKind::TarBz2),
        ("alias.txz", ArchiveKind::TarXz),
        ("UPPER.ZIP", ArchiveKind::Zip),
        ("UPPER.TAR.GZ", ArchiveKind::TarGz),
        ("UPPER.7Z", ArchiveKind::SevenZ),
    ] {
        let request = archive::detect(&root, rel)
            .await
            .unwrap_or_else(|| panic!("{rel} was not detected"));
        assert_eq!(request.kind, kind, "{rel}");
        assert_eq!(request.archive_rel, rel, "{rel}");
    }

    // Real directories win, even when their name ends in `.zip`; the first
    // real archive segment below them becomes the outermost archive.
    assert!(archive::detect(&root, "real.zip").await.is_none());
    assert!(archive::detect(&root, "real.zip/inside.md").await.is_none());
    let request = archive::detect(&root, "real.zip/nested-real.zip")
        .await
        .unwrap();
    assert_eq!(request.archive_rel, "real.zip/nested-real.zip");
    assert_eq!(request.entry_rel, "");
    let request = archive::detect(&root, "real.zip/nested-real.zip/docs/a.md")
        .await
        .unwrap();
    assert_eq!(request.archive_rel, "real.zip/nested-real.zip");
    assert_eq!(request.entry_rel, "docs/a.md");

    for rel in [
        "notes.txt",
        "archive.rar",
        "unsupported.tar.zst",
        "word.docx",
        "word.zipx",
        "plain.gz",
        "home.md",
        "missing.zip/docs/a.md",
        "docs/a.md",
    ] {
        assert!(
            archive::detect(&root, rel).await.is_none(),
            "{rel} must not be detected as an archive"
        );
    }
}

#[tokio::test]
async fn virtual_paths_redirect_and_render_archive_directories() {
    let root = fixture_root("ARC-01");
    let router = app(state(&root));

    // Bare container URL redirects into the virtual root and keeps the query.
    let (status, headers, _) = get(&router, "/sample.zip").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sample.zip/");
    let (status, headers, _) = get(&router, "/sample.zip?raw=1").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sample.zip/?raw=1");
    let (status, headers, _) = get(&router, "/sample.zip?view=1").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sample.zip/?view=1");

    // Container download is the original archive bytes, never a virtual page.
    let sample_archive_bytes = fs::read(root.join("sample.zip")).unwrap();
    let (status, headers, body) = get(&router, "/sample.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert_eq!(
        body, sample_archive_bytes,
        "container download is byte-identical to sample.zip"
    );
    assert!(
        header(&headers, "content-disposition").contains("filename=\"sample.zip\""),
        "{}",
        header(&headers, "content-disposition")
    );

    let (status, _, html) = get_doc(&router, "/sample.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("<title>sample.zip · mirador</title>"),
        "{html}"
    );
    assert!(html.contains("下载压缩包"), "{html}");
    assert!(html.contains("href=\"/sample.zip?download=1\""), "{html}");
    assert!(html.contains("5 个条目"), "{html}");
    assert!(html.contains("href=\"/sample.zip/docs/\""), "{html}");
    assert!(
        html.contains(
            "href=\"/sample.zip/inner.zip\" title=\"inner.zip\" data-loading-scene=\"extract\""
        ),
        "archive row keeps the extract scene: {html}"
    );
    assert!(!html.contains("archive-depth-notice"), "{html}");

    // Virtual directory URLs and query preservation.
    for (from, to) in [
        ("/sample.zip/docs", "/sample.zip/docs/"),
        ("/sample.zip/docs?view=1", "/sample.zip/docs/?view=1"),
        (
            "/sample.zip/docs?download=zip",
            "/sample.zip/docs/?download=zip",
        ),
        ("/sample.zip/inner.zip", "/sample.zip/inner.zip/"),
    ] {
        let (status, headers, _) = get(&router, from).await;
        assert_eq!(status, StatusCode::MOVED_PERMANENTLY, "{from}");
        assert_eq!(header(&headers, "location"), to, "{from}");
    }
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "href=\"/sample.zip/docs/a.md\"",
        "href=\"/sample.zip/docs/page.html\"",
        "href=\"/sample.zip/docs/pic.png\"",
        "href=\"/sample.zip/docs/page.html?raw=1\"",
        "href=\"/sample.zip/docs/a.md?download=1\"",
        "data-media=\"image\"",
    ] {
        assert!(html.contains(needle), "missing {needle} in {html}");
    }

    // `download=1` on a virtual directory does not create an attachment; only
    // `download=zip` packages a folder (ARC-06).
    let (status, headers, html) = get_doc(&router, "/sample.zip/docs/?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(html.contains("a.md"), "{html}");

    // A file URL with a trailing slash (literal or encoded) is not a directory.
    for uri in ["/sample.zip/docs/a.md/", "/sample.zip/docs/a.md%2f"] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    // Virtual entry dispatch: Markdown rendered, raw source, view alias, download.
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/a.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<article"), "{html}");
    assert!(html.contains("Archive A"), "{html}");
    assert!(html.contains("src=\"/sample.zip/docs/pic.png\""), "{html}");
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/a.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("id=\"L1\""), "{html}");
    assert!(html.contains("href=\"/sample.zip/docs/a.md\""), "{html}");
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/a.md?view=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("<article"),
        "view=1 keeps the rendered page: {html}"
    );
    assert!(!html.contains("class=\"source-wrap\""), "{html}");
    let (status, headers, body) = get(&router, "/sample.zip/docs/a.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"a.md\""));
    assert_eq!(
        String::from_utf8(body).unwrap(),
        "# Archive A\n\n![pic](pic.png)\n"
    );

    // CSS is a source page on navigation and raw bytes as a subresource.
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/style.css").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    let (status, headers, body) = get_with_headers(
        &router,
        "/sample.zip/docs/style.css",
        &[("sec-fetch-dest", "style")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/css"));
    assert!(String::from_utf8(body).unwrap().contains("body {"));

    // A real directory named `real.zip` keeps listing real files; an archive
    // below it becomes the outermost virtual archive at its own segment.
    let (status, _, html) = get_doc(&router, "/real.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inside.md"), "{html}");
    assert!(html.contains("nested-real.zip"), "{html}");
    assert!(
        !html.contains("下载压缩包"),
        "real directory is not an archive: {html}"
    );
    let (status, _, html) = get_doc(&router, "/real.zip/inside.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("real directory wins"), "{html}");
    let (status, _, html) = get_doc(&router, "/real.zip/nested-real.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("下载压缩包"), "{html}");
    assert!(
        html.contains("href=\"/real.zip/nested-real.zip/docs/\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/real.zip/\""),
        "archive crumb keeps the real prefix: {html}"
    );
    let (status, _, html) = get_doc(&router, "/real.zip/nested-real.zip/docs/a.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Archive A"), "{html}");
    assert!(
        html.contains("src=\"/real.zip/nested-real.zip/docs/pic.png\""),
        "{html}"
    );

    // Unsupported extensions stay ordinary files: no virtual directory exists.
    for rel in [
        "archive.rar",
        "unsupported.tar.zst",
        "word.docx",
        "word.zipx",
        "plain.gz",
    ] {
        let (status, _, _) = get(&router, &format!("/{rel}/")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "/{rel}/");
        let (status, _, body) = get(&router, &format!("/{rel}")).await;
        assert_eq!(status, StatusCode::OK, "/{rel}");
        assert!(
            !body.starts_with(b"<"),
            "{rel} is served as an ordinary binary file"
        );
    }
    let (status, _, html) = get_doc(&router, "/notes.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("ordinary text file"), "{html}");
    let (status, _, _) = get(&router, "/notes.txt/").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn virtual_file_dispatch_covers_every_preview_kind() {
    let root = fixture_root("ARC-01");
    let router = app(state(&root));

    // Markdown, text, source and JSON entries render their preview shells.
    let (status, _, html) = get_doc(&router, "/types.zip/note.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<article"), "{html}");
    assert!(html.contains("Types note"), "{html}");
    assert!(html.contains("src=\"/types.zip/pic.png\""), "{html}");
    assert!(html.contains("href=\"/types.zip/plain.txt\""), "{html}");
    let (status, headers, body) = get(&router, "/types.zip/note.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"note.md\""));
    assert!(String::from_utf8(body).unwrap().starts_with("# Types note"));

    for (rel, needle) in [
        ("plain.txt", "plain text entry"),
        ("snippet.py", "python source"),
        ("data.json", "kind"),
        ("manifest.mf", "Manifest-Version: 1.0"),
    ] {
        let (status, _, html) = get_doc(&router, &format!("/types.zip/{rel}")).await;
        assert_eq!(status, StatusCode::OK, "{rel}");
        assert!(html.contains("class=\"source-wrap\""), "{rel}: {html}");
        assert!(html.contains(needle), "{rel}: {html}");
    }
    let (_, _, mf) = get_doc(&router, "/types.zip/manifest.mf").await;
    assert!(
        !mf.contains(">预览<"),
        "manifest.mf stays source-only: {mf}"
    );

    // HTML and XHTML: raw same-origin documents, no CSP, source on ?raw=1.
    for (rel, mime, needle) in [
        ("page.html", "text/html", "html-entry"),
        ("page.xhtml", "application/xhtml+xml", "xhtml-entry"),
        ("page.xht", "application/xhtml+xml", "xht-entry"),
    ] {
        let uri = format!("/types.zip/{rel}");
        let (status, headers, body) = get(&router, &uri).await;
        assert_eq!(status, StatusCode::OK, "{rel}");
        assert_eq!(header(&headers, "content-type"), mime, "{rel}");
        assert!(headers.get("content-security-policy").is_none(), "{rel}");
        let raw = String::from_utf8(body).unwrap();
        assert!(raw.contains(needle), "{rel}: {raw}");
        assert!(
            !raw.contains("class=\"source-wrap\""),
            "{rel}: raw document"
        );

        let (status, _, source) = get_doc(&router, &format!("{uri}?raw=1")).await;
        assert_eq!(status, StatusCode::OK, "{rel}?raw=1");
        assert!(source.contains("class=\"source-wrap\""), "{rel}: {source}");
        assert!(
            source.contains(&format!("href=\"{uri}\"")),
            "{rel}: {source}"
        );
        assert!(source.contains(">预览<"), "{rel}: preview action: {source}");
        assert!(
            source.contains(">XHTML<") || source.contains(">HTML<"),
            "{rel}: source label: {source}"
        );

        let (status, headers, body) = get(&router, &format!("{uri}?download=1")).await;
        assert_eq!(status, StatusCode::OK, "{rel}?download=1");
        assert!(header(&headers, "content-disposition").contains("attachment"));
        assert_eq!(header(&headers, "content-type"), mime);
        assert!(String::from_utf8(body).unwrap().contains(needle));
    }

    // Images and audio/video are streamed inline; no attachment unless asked.
    let types_archive_bytes = fs::read(root.join("types.zip")).unwrap();
    for (rel, mime, magic) in [
        ("pic.png", "image/png", &b"\x89PNG"[..]),
        ("clip.mp3", "audio/mpeg", &b"ID3"[..]),
        ("clip.mp4", "video/mp4", &b"\x00\x00\x00\x18ftyp"[..]),
    ] {
        let expected = zip_entry_bytes(&types_archive_bytes, rel);
        let (status, headers, body) = get(&router, &format!("/types.zip/{rel}")).await;
        assert_eq!(status, StatusCode::OK, "{rel}");
        assert_eq!(header(&headers, "content-type"), mime, "{rel}");
        assert!(body.starts_with(magic), "{rel} bytes");
        assert_eq!(body, expected, "{rel} inline bytes match the ZIP entry");
        assert_eq!(header(&headers, "content-disposition"), "", "{rel} inline");
        let (status, headers, download) =
            get(&router, &format!("/types.zip/{rel}?download=1")).await;
        assert_eq!(status, StatusCode::OK, "{rel} download");
        assert!(header(&headers, "content-disposition").contains("attachment"));
        assert_eq!(
            download, expected,
            "{rel} download bytes match the ZIP entry"
        );
    }

    // Unknown binaries stay octet-stream inline and never become a source page.
    for rel in ["blob.bin", "noext"] {
        let uri = format!("/types.zip/{rel}");
        let (status, headers, body) = get(&router, &uri).await;
        assert_eq!(status, StatusCode::OK, "{rel}");
        assert_eq!(header(&headers, "content-type"), "application/octet-stream");
        assert_eq!(header(&headers, "content-disposition"), "", "{rel} inline");
        assert!(body.contains(&0), "{rel} keeps binary bytes");
        let (status, headers, body) = get(&router, &format!("{uri}?download=1")).await;
        assert_eq!(status, StatusCode::OK);
        assert!(header(&headers, "content-disposition").contains("attachment"));
        assert_eq!(
            body,
            get(&router, &uri).await.2,
            "{rel} download bytes equal inline"
        );
    }

    // The virtual directory page exposes media hooks for browser islands.
    let (_, _, listing) = get_doc(&router, "/types.zip/").await;
    for needle in [
        "data-media=\"image\"",
        "data-media=\"audio\"",
        "data-media=\"video\"",
        "data-media-src=\"/types.zip/clip.mp3\"",
        "href=\"/types.zip/page.xhtml?raw=1\"",
        "href=\"/types.zip/page.xht?raw=1\"",
        "href=\"/types.zip/manifest.mf?download=1\"",
    ] {
        assert!(listing.contains(needle), "missing {needle} in {listing}");
    }
    assert!(
        !listing.contains("manifest.mf?raw=1"),
        ".mf has no separate preview action: {listing}"
    );
}

#[tokio::test]
async fn epub_jar_and_apk_are_browsed_as_archives_not_executed() {
    let root = fixture_root("ARC-01");
    let router = app(state(&root));

    // EPUB is a virtual archive; its XHTML chapter stays a raw XHTML document.
    let (status, _, html) = get_doc(&router, "/sample.epub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"current\">sample.epub"), "{html}");
    assert!(html.contains("OEBPS"), "{html}");
    assert!(!html.contains("epub-reader"), "{html}");
    let (status, headers, body) = get(&router, "/sample.epub/OEBPS/chapter1.xhtml").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/xhtml+xml");
    assert!(headers.get("content-security-policy").is_none());
    let raw = String::from_utf8(body).unwrap();
    assert!(raw.contains("xhtmlneedle"), "{raw}");
    assert!(!raw.contains("class=\"source-wrap\""), "{raw}");
    let (_, _, source) = get_doc(&router, "/sample.epub/OEBPS/chapter1.xhtml?raw=1").await;
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(
        source.contains("href=\"/sample.epub/OEBPS/chapter1.xhtml\""),
        "{source}"
    );
    let (_, _, listing) = get_doc(&router, "/sample.epub/OEBPS/").await;
    assert!(
        listing.contains("href=\"/sample.epub/OEBPS/chapter1.xhtml?raw=1\""),
        "{listing}"
    );

    // JAR manifest stays a source page; the jar is never executed.
    let (status, _, html) = get_doc(&router, "/sample.jar/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("META-INF"), "{html}");
    assert!(!html.contains("jar-runner"), "{html}");
    let (status, _, manifest) = get_doc(&router, "/sample.jar/META-INF/MANIFEST.MF").await;
    assert_eq!(status, StatusCode::OK);
    assert!(manifest.contains("class=\"source-wrap\""), "{manifest}");
    assert!(manifest.contains("Manifest-Version"), "{manifest}");
    assert!(!manifest.contains(">预览<"), "{manifest}");

    // APK entries are plain archive entries; dex/arsc stay binary, never run.
    let (status, _, listing) = get_doc(&router, "/sample.apk/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("AndroidManifest.xml"), "{listing}");
    assert!(listing.contains("classes.dex"), "{listing}");
    let (status, headers, body) = get(&router, "/sample.apk/classes.dex").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/octet-stream");
    assert!(body.starts_with(b"dex\n035\x00"), "dex bytes");
    assert_eq!(header(&headers, "content-disposition"), "");
    let (status, _, manifest) = get_doc(&router, "/sample.apk/AndroidManifest.xml").await;
    assert_eq!(status, StatusCode::OK);
    assert!(manifest.contains("class=\"source-wrap\""), "{manifest}");
    assert!(manifest.contains("demo.types"), "{manifest}");
    let (status, headers, body) = get(&router, "/sample.apk/assets/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(String::from_utf8(body).unwrap().contains("APK HTML"));
}
