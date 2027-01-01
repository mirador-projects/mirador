//! ARC-04: links, special entries and the archive-root containment boundary.

use super::support::*;

use std::fs;
#[cfg(unix)]
use std::io::Write;
#[cfg(unix)]
use std::path::Path;

use axum::http::StatusCode;
use mirador::test_support::archive::{ArchiveStore, SkippedEntries};

#[cfg(unix)]
fn raw_tar_header(
    entry_type: tar::EntryType,
    name: &str,
    size: usize,
    link: Option<&str>,
) -> tar::Header {
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(entry_type);
    header.set_size(size as u64);
    header.set_mode(0o644);
    if let Some(link) = link {
        header.set_link_name(link).unwrap();
    }
    let bytes = header.as_mut_bytes();
    bytes[..name.len()].copy_from_slice(name.as_bytes());
    header.set_cksum();
    header
}

#[cfg(unix)]
fn append_tar<W: Write>(
    builder: &mut tar::Builder<W>,
    entry_type: tar::EntryType,
    name: &str,
    data: &[u8],
    link: Option<&str>,
) {
    let header = raw_tar_header(entry_type, name, data.len(), link);
    builder.append(&header, data).unwrap();
}

#[cfg(unix)]
fn build_tar_gz<F>(path: &Path, fill: F)
where
    F: FnOnce(&mut tar::Builder<flate2::write::GzEncoder<fs::File>>),
{
    let file = fs::File::create(path).unwrap();
    let encoder = flate2::write::GzEncoder::new(file, flate2::Compression::default());
    let mut builder = tar::Builder::new(encoder);
    fill(&mut builder);
    builder.finish().unwrap();
    let encoder = builder.into_inner().unwrap();
    encoder.finish().unwrap();
}

#[cfg(unix)]
fn build_zip<F>(path: &Path, fill: F)
where
    F: FnOnce(&mut zip::ZipWriter<fs::File>),
{
    let file = fs::File::create(path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    fill(&mut writer);
    writer.finish().unwrap();
}

#[cfg(unix)]
fn stored() -> zip::write::SimpleFileOptions {
    zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)
}

/// Archive fixtures with in-root plus out-of-root links, in every supported
/// container. Counts include the added `escape-link -> ../outside-secret`.
#[cfg(unix)]
const FIXTURES: [(&str, SkippedEntries, usize, &str); 8] = [
    (
        "links.tar.gz",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 3,
        },
        8,
        "已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。",
    ),
    (
        "links.tar.xz",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 3,
        },
        8,
        "已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。",
    ),
    (
        "links.zip",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 3,
        },
        8,
        "已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。",
    ),
    (
        "links.7z",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 1,
        },
        5,
        "已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。",
    ),
    (
        "trusted-links.tar.gz",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 1,
            special: 3,
        },
        15,
        "已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。",
    ),
    (
        "trusted-links.tar.xz",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 1,
            special: 3,
        },
        13,
        "已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。",
    ),
    (
        "trusted-links.zip",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 4,
        },
        12,
        "已跳过 6 个无法处理的文件（链接文件 2、特殊文件 4）；其余内容可正常预览。",
    ),
    (
        "trusted-links.7z",
        SkippedEntries {
            symlinks: 2,
            hardlinks: 0,
            special: 1,
        },
        10,
        "已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。",
    ),
];

#[cfg(unix)]
fn redirected_to(location: &str, expected: &str) {
    assert_eq!(location, expected);
}

#[cfg(unix)]
#[test]
fn unified_containment_materializes_in_root_links_and_skips_the_rest() {
    let root = fixture_root("ARC-04");
    let store = ArchiveStore::isolated();

    for (name, skipped, entries, notice) in FIXTURES {
        let extracted = store.get(&archive_request(&root.join(name))).unwrap();
        assert_eq!(extracted.skipped, skipped, "{name}");
        assert_eq!(extracted.entries, entries, "{name}");
        assert_eq!(
            extracted.skipped.notice().as_deref(),
            Some(notice),
            "{name}"
        );
        assert!(
            fs::read_to_string(extracted.root.join("docs/ok.md"))
                .unwrap()
                .contains("Safe entry"),
            "{name}: regular files survive"
        );
        assert!(
            fs::read_to_string(extracted.root.join("docs/note.txt"))
                .unwrap()
                .contains("still readable"),
            "{name}: regular files survive"
        );
        // No link ever resolves to a host path: the host and escaping targets
        // are refused at extraction time, so the entries do not exist at all.
        for absent in [
            "host-link",
            "escape-link",
            "pipe",
            "dev-null",
            "block-dev",
            "socket",
        ] {
            assert!(
                fs::symlink_metadata(extracted.root.join(absent)).is_err(),
                "{name}: {absent} must not be materialized"
            );
        }
        if name.starts_with("links.") {
            if name != "links.7z" && !name.ends_with(".zip") {
                let hard = fs::symlink_metadata(extracted.root.join("link-hard")).unwrap();
                assert!(
                    hard.file_type().is_file(),
                    "{name}: hardlink is a regular file"
                );
                assert_eq!(
                    fs::read_to_string(extracted.root.join("link-hard")).unwrap(),
                    "# Safe entry\n",
                    "{name}"
                );
            }
            for absent in ["link-sym", "leak", "escape-link"] {
                assert!(
                    fs::symlink_metadata(extracted.root.join(absent)).is_err(),
                    "{name}: {absent}"
                );
            }
            continue;
        }
        // Richer fixtures: in-root relative and directory links are materialized
        // with their stored targets and stay readable inside the archive root.
        assert_eq!(
            fs::read_link(extracted.root.join("alias.md")).unwrap(),
            Path::new("docs/ok.md"),
            "{name}"
        );
        assert_eq!(
            fs::read_link(extracted.root.join("docs/sub-link")).unwrap(),
            Path::new("sub"),
            "{name}"
        );
        if name.contains("tar") {
            assert_eq!(
                fs::read_link(extracted.root.join("docs/rel.md")).unwrap(),
                Path::new("ok.md"),
                "{name}"
            );
            let hard = fs::symlink_metadata(extracted.root.join("hard-copy.md")).unwrap();
            assert!(hard.file_type().is_file(), "{name}: hardlink regular file");
            assert_eq!(
                fs::read_to_string(extracted.root.join("hard-copy.md")).unwrap(),
                "# Safe entry\n",
                "{name}"
            );
            assert!(
                fs::symlink_metadata(extracted.root.join("missing-hard")).is_err(),
                "{name}: missing hardlink target stays skipped"
            );
        }
        assert_eq!(
            fs::read_to_string(extracted.root.join("alias.md")).unwrap(),
            "# Safe entry\n",
            "{name}"
        );
        if name.contains("tar") {
            assert_eq!(
                fs::read_to_string(extracted.root.join("docs/rel.md")).unwrap(),
                "# Safe entry\n",
                "{name}"
            );
        }
        assert_eq!(
            fs::read_to_string(extracted.root.join("docs/sub-link/x.md")).unwrap(),
            "# Sub entry\n",
            "{name}"
        );
        assert!(
            fs::metadata(extracted.root.parent().unwrap().join("outside-secret")).is_err(),
            "{name}: no host file is created outside the extraction root"
        );
    }
}

#[cfg(not(unix))]
#[test]
fn non_unix_skips_symlinks_but_keeps_in_root_hardlinks() {
    let root = fixture_root("ARC-04");
    let store = ArchiveStore::isolated();
    let extracted = store
        .get(&archive_request(&root.join("trusted-links.tar.gz")))
        .unwrap();
    assert_eq!(
        extracted.skipped,
        SkippedEntries {
            symlinks: 5,
            hardlinks: 1,
            special: 3,
        }
    );
    let hard = fs::symlink_metadata(extracted.root.join("hard-copy.md")).unwrap();
    assert!(hard.file_type().is_file());
    for absent in ["alias.md", "docs/sub-link", "host-link", "escape-link"] {
        assert!(fs::symlink_metadata(extracted.root.join(absent)).is_err());
    }
}

#[cfg(not(unix))]
#[test]
fn non_unix_skip_counts_cover_zip_and_7z() {
    // The Windows integration branch cannot run in CI (Windows job only runs
    // cargo test); assert the same ZIP/7z skip counters in the unit target.
    let root = fixture_root("ARC-04");
    let store = ArchiveStore::isolated();
    for (name, skipped, entries) in [
        (
            "trusted-links.zip",
            SkippedEntries {
                symlinks: 4,
                hardlinks: 0,
                special: 4,
            },
            12,
        ),
        (
            "trusted-links.7z",
            SkippedEntries {
                symlinks: 4,
                hardlinks: 0,
                special: 1,
            },
            10,
        ),
    ] {
        let extracted = store.get(&archive_request(&root.join(name))).unwrap();
        assert_eq!(extracted.entries, entries, "{name}");
        assert_eq!(extracted.skipped, skipped, "{name}");
        assert!(
            fs::symlink_metadata(extracted.root.join("alias.md")).is_err(),
            "{name}: in-root symlink is skipped"
        );
        assert!(
            fs::read_to_string(extracted.root.join("docs/ok.md"))
                .unwrap()
                .contains("Safe entry"),
            "{name}: regular files survive"
        );
    }
}

#[cfg(unix)]
#[test]
fn tar_symlinks_are_relative_to_the_entry_parent_and_stay_in_root() {
    let dir = tempfile::tempdir().unwrap();
    let archive = dir.path().join("symlinks.tar.gz");
    build_tar_gz(&archive, |builder| {
        append_tar(
            builder,
            tar::EntryType::Regular,
            "docs/ok.md",
            b"# Safe entry\n",
            None,
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "alias.md",
            b"",
            Some("docs/ok.md"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "docs/rel.md",
            b"",
            Some("ok.md"),
        );
        // `../alias.md` from `docs/` normalizes to `alias.md` in the root.
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "docs/up.md",
            b"",
            Some("../alias.md"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "nested/up",
            b"",
            Some(".."),
        );
        append_tar(builder, tar::EntryType::Symlink, "dot-link", b"", Some("."));
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "host-link",
            b"",
            Some("/etc/passwd"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "escape-root",
            b"",
            Some("../outside-secret"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "sub/escape",
            b"",
            Some("../../outside-secret"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "backslash",
            b"",
            Some("..\\outside-secret"),
        );
        append_tar(builder, tar::EntryType::Fifo, "pipe", b"", None);
    });

    let store = ArchiveStore::isolated();
    let extracted = store.get(&archive_request(&archive)).unwrap();
    assert_eq!(extracted.entries, 11);
    assert_eq!(
        extracted.skipped,
        SkippedEntries {
            symlinks: 4,
            hardlinks: 0,
            special: 1,
        }
    );
    assert_eq!(
        extracted.skipped.notice().as_deref(),
        Some("已跳过 5 个无法处理的文件（链接文件 4、特殊文件 1）；其余内容可正常预览。")
    );
    // In-root targets are stored verbatim and readable through the link.
    for (rel, target) in [
        ("alias.md", "docs/ok.md"),
        ("docs/rel.md", "ok.md"),
        ("docs/up.md", "../alias.md"),
        ("nested/up", ".."),
        ("dot-link", "."),
    ] {
        assert_eq!(
            fs::read_link(extracted.root.join(rel)).unwrap(),
            Path::new(target),
            "{rel}"
        );
    }
    for rel in [
        "alias.md",
        "docs/rel.md",
        "docs/up.md",
        "nested/up/docs/ok.md",
        "dot-link/docs/ok.md",
        "docs/ok.md",
    ] {
        assert_eq!(
            fs::read_to_string(extracted.root.join(rel)).unwrap(),
            "# Safe entry\n",
            "{rel}"
        );
    }
    for absent in [
        "host-link",
        "escape-root",
        "sub/escape",
        "backslash",
        "pipe",
    ] {
        assert!(
            fs::symlink_metadata(extracted.root.join(absent)).is_err(),
            "{absent}"
        );
    }
    assert!(fs::metadata(dir.path().join("outside-secret")).is_err());
}

#[cfg(unix)]
#[test]
fn hardlinks_only_point_at_already_extracted_regular_files_in_root() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    let archive = dir.path().join("tar-links.tar.gz");
    build_tar_gz(&archive, |builder| {
        append_tar(
            builder,
            tar::EntryType::Regular,
            "docs/ok.md",
            b"# Safe entry\n",
            None,
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "alias.md",
            b"",
            Some("docs/ok.md"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "host-link",
            b"",
            Some("/etc/passwd"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "dir-link",
            b"",
            Some("docs"),
        );
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "escape-rel",
            b"",
            Some("../outside-secret"),
        );
        append_tar(
            builder,
            tar::EntryType::Link,
            "hard.md",
            b"",
            Some("docs/ok.md"),
        );
        // Target appears later: a hardlink may only point at already extracted files.
        append_tar(
            builder,
            tar::EntryType::Link,
            "future-hard",
            b"",
            Some("later.md"),
        );
        append_tar(
            builder,
            tar::EntryType::Link,
            "missing-hard",
            b"",
            Some("docs/missing.md"),
        );
        append_tar(
            builder,
            tar::EntryType::Link,
            "escape-hard",
            b"",
            Some("/etc/passwd"),
        );
        append_tar(builder, tar::EntryType::Symlink, "out", b"", Some("/etc"));
        append_tar(
            builder,
            tar::EntryType::Link,
            "leak-hard",
            b"",
            Some("out/passwd"),
        );
        append_tar(builder, tar::EntryType::Fifo, "pipe", b"", None);
        append_tar(builder, tar::EntryType::Char, "dev-null", b"", None);
        append_tar(builder, tar::EntryType::Block, "block-dev", b"", None);
        append_tar(
            builder,
            tar::EntryType::Regular,
            "later.md",
            b"# Later\n",
            None,
        );
    });

    let store = ArchiveStore::isolated();
    let extracted = store.get(&archive_request(&archive)).unwrap();
    assert_eq!(extracted.entries, 15);
    assert_eq!(
        extracted.skipped,
        SkippedEntries {
            symlinks: 3,
            hardlinks: 4,
            special: 3,
        }
    );
    assert_eq!(
        extracted.skipped.notice().as_deref(),
        Some("已跳过 10 个无法处理的文件（链接文件 7、特殊文件 3）；其余内容可正常预览。")
    );

    // Stored relative targets are kept verbatim; in-root links stay readable.
    assert_eq!(
        fs::read_link(extracted.root.join("alias.md")).unwrap(),
        Path::new("docs/ok.md")
    );
    assert_eq!(
        fs::read_link(extracted.root.join("dir-link")).unwrap(),
        Path::new("docs")
    );
    assert_eq!(
        fs::read_to_string(extracted.root.join("alias.md")).unwrap(),
        "# Safe entry\n"
    );
    assert_eq!(
        fs::read_to_string(extracted.root.join("dir-link/ok.md")).unwrap(),
        "# Safe entry\n"
    );

    // In-archive hardlink is a regular file; missing/later/escaping ones stay skipped.
    let hard_meta = fs::symlink_metadata(extracted.root.join("hard.md")).unwrap();
    assert!(hard_meta.file_type().is_file());
    assert_eq!(
        fs::read_to_string(extracted.root.join("hard.md")).unwrap(),
        "# Safe entry\n"
    );
    for absent in [
        "future-hard",
        "missing-hard",
        "escape-hard",
        "leak-hard",
        "host-link",
        "escape-rel",
        "out",
        "pipe",
        "dev-null",
        "block-dev",
    ] {
        assert!(
            fs::symlink_metadata(extracted.root.join(absent)).is_err(),
            "{absent} must not be materialized"
        );
    }
    assert!(extracted.root.join("later.md").is_file());
    assert!(!outside.join("outside-secret").exists());
}

#[cfg(unix)]
#[test]
fn zip_symlink_targets_are_validated_against_the_archive_root() {
    let dir = tempfile::tempdir().unwrap();
    let archive = dir.path().join("links.zip");
    let long_target = "x".repeat(4097);
    build_zip(&archive, |writer| {
        writer.start_file("docs/ok.md", stored()).unwrap();
        writer.write_all(b"# Safe entry\n").unwrap();
        let symlink = zip::write::SimpleFileOptions::default();
        writer
            .add_symlink("alias.md", "docs/ok.md", symlink)
            .unwrap();
        writer
            .add_symlink("dotdot-ok", "./docs/../docs/ok.md", symlink)
            .unwrap();
        writer
            .add_symlink("host-link", "/etc/passwd", symlink)
            .unwrap();
        writer
            .add_symlink("escape-link", "../outside-secret", symlink)
            .unwrap();
        writer
            .add_symlink("escape-deep", "../../outside-secret", symlink)
            .unwrap();
        writer
            .add_symlink("sub/escape", "../../outside-secret", symlink)
            .unwrap();
        writer
            .add_symlink("backslash-link", "..\\outside-secret", symlink)
            .unwrap();
        writer.add_symlink("empty-link", "", symlink).unwrap();
        writer.add_symlink("nul-link", "a\0b", symlink).unwrap();
        writer
            .add_symlink("long-link", &long_target, symlink)
            .unwrap();
        let socket = zip::write::SimpleFileOptions::default()
            .system(zip::System::Unix)
            .external_attributes(0o140644u32 << 16);
        writer.start_file("socket", socket).unwrap();
    });

    let store = ArchiveStore::isolated();
    let extracted = store.get(&archive_request(&archive)).unwrap();
    assert_eq!(extracted.entries, 12);
    assert_eq!(
        extracted.skipped,
        SkippedEntries {
            symlinks: 8,
            hardlinks: 0,
            special: 1,
        }
    );
    assert_eq!(
        extracted.skipped.notice().as_deref(),
        Some("已跳过 9 个无法处理的文件（链接文件 8、特殊文件 1）；其余内容可正常预览。")
    );
    assert_eq!(
        fs::read_link(extracted.root.join("alias.md")).unwrap(),
        Path::new("docs/ok.md")
    );
    assert_eq!(
        fs::read_link(extracted.root.join("dotdot-ok")).unwrap(),
        Path::new("./docs/../docs/ok.md")
    );
    assert_eq!(
        fs::read_to_string(extracted.root.join("alias.md")).unwrap(),
        "# Safe entry\n"
    );
    assert_eq!(
        fs::read_to_string(extracted.root.join("dotdot-ok")).unwrap(),
        "# Safe entry\n"
    );
    for absent in [
        "host-link",
        "escape-link",
        "escape-deep",
        "sub/escape",
        "backslash-link",
        "empty-link",
        "nul-link",
        "long-link",
        "socket",
    ] {
        assert!(
            fs::symlink_metadata(extracted.root.join(absent)).is_err(),
            "{absent} must not be materialized"
        );
    }
}

#[cfg(unix)]
#[test]
fn writes_refuse_to_traverse_or_overwrite_materialized_symlinks() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    let store = ArchiveStore::isolated();

    // Parent path through a materialized symlink: regular files/dirs are a hard
    // error (the whole archive is rejected); hardlinks/symlinks are skipped.
    fn parent_tar(path: &Path, variant: &str) {
        build_tar_gz(path, |builder| {
            append_tar(
                builder,
                tar::EntryType::Regular,
                "docs/ok.md",
                b"# Safe entry\n",
                None,
            );
            append_tar(builder, tar::EntryType::Symlink, "out", b"", Some("docs"));
            match variant {
                "file" => append_tar(
                    builder,
                    tar::EntryType::Regular,
                    "out/evil.txt",
                    b"PWN!",
                    None,
                ),
                "dir" => append_tar(
                    builder,
                    tar::EntryType::Directory,
                    "out/evil-dir/",
                    b"",
                    None,
                ),
                "hardlink" => append_tar(
                    builder,
                    tar::EntryType::Link,
                    "out/evil-hard",
                    b"",
                    Some("docs/ok.md"),
                ),
                "symlink" => append_tar(
                    builder,
                    tar::EntryType::Symlink,
                    "out/evil-link",
                    b"",
                    Some("elsewhere"),
                ),
                other => panic!("unknown variant {other}"),
            }
        });
    }
    for variant in ["file", "dir"] {
        let archive = dir.path().join(format!("through-{variant}.tar.gz"));
        parent_tar(&archive, variant);
        let error = store.get(&archive_request(&archive)).unwrap_err();
        assert!(error.message.contains("经过软链接"), "{variant}: {error}");
        assert_eq!(error.copy().title, "压缩包内路径不安全");
    }
    for (variant, skipped) in [
        (
            "hardlink",
            SkippedEntries {
                hardlinks: 1,
                ..Default::default()
            },
        ),
        (
            "symlink",
            SkippedEntries {
                symlinks: 1,
                ..Default::default()
            },
        ),
    ] {
        let archive = dir.path().join(format!("through-{variant}.tar.gz"));
        parent_tar(&archive, variant);
        let extracted = store.get(&archive_request(&archive)).unwrap();
        assert_eq!(extracted.skipped, skipped, "{variant}");
        assert_eq!(
            fs::read_link(extracted.root.join("out")).unwrap(),
            Path::new("docs"),
            "{variant}: the parent link itself is materialized"
        );
        assert!(fs::symlink_metadata(extracted.root.join("out/evil-hard")).is_err());
        assert!(fs::symlink_metadata(extracted.root.join("out/evil-link")).is_err());
        assert!(!outside.join("evil-hard").exists());
        assert!(!outside.join("evil-link").exists());
    }

    // A same-name second entry is rejected by the duplicate-path guard before
    // it can touch a materialized symlink; the final-target symlink guard is
    // reached through a case-insensitive filesystem alias (macOS/Windows).
    fn same_name_tar(path: &Path, variant: &str) {
        build_tar_gz(path, |builder| {
            append_tar(
                builder,
                tar::EntryType::Regular,
                "docs/ok.md",
                b"# Safe entry\n",
                None,
            );
            append_tar(
                builder,
                tar::EntryType::Symlink,
                "alias",
                b"",
                Some("docs/ok.md"),
            );
            match variant {
                "file" => append_tar(builder, tar::EntryType::Regular, "alias", b"PWN!", None),
                "dir" => append_tar(builder, tar::EntryType::Directory, "alias/", b"", None),
                other => panic!("unknown variant {other}"),
            }
        });
    }
    for variant in ["file", "dir"] {
        let archive = dir.path().join(format!("same-name-{variant}.tar.gz"));
        same_name_tar(&archive, variant);
        let error = store.get(&archive_request(&archive)).unwrap_err();
        assert!(error.message.contains("重复路径"), "{variant}: {error}");
        assert_eq!(error.copy().title, "压缩包内路径不安全");
    }

    // Case alias of an existing symlink: on a case-insensitive filesystem the
    // guard refuses to write through the link; on a case-sensitive filesystem
    // the names are distinct entries and extraction succeeds. Windows is
    // covered by ARC-03's case-only duplicate-path unit case.
    let probe = dir.path().join("case-probe");
    fs::write(&probe, "x").unwrap();
    let case_insensitive = probe.with_file_name("CASE-PROBE").exists();
    for (variant, content) in [("file", b"PWN!".as_slice()), ("dir", b"")] {
        let archive = dir.path().join(format!("case-{variant}.tar.gz"));
        build_tar_gz(&archive, |builder| {
            append_tar(
                builder,
                tar::EntryType::Regular,
                "docs/ok.md",
                b"# Safe entry\n",
                None,
            );
            append_tar(
                builder,
                tar::EntryType::Symlink,
                "alias",
                b"",
                Some("docs/ok.md"),
            );
            if variant == "file" {
                append_tar(builder, tar::EntryType::Regular, "ALIAS", content, None);
            } else {
                append_tar(builder, tar::EntryType::Directory, "ALIAS/", b"", None);
            }
        });
        let request = archive_request(&archive);
        if case_insensitive {
            let error = store.get(&request).unwrap_err();
            assert!(
                error.message.contains("经过软链接"),
                "case-insensitive {variant}: {error}"
            );
            assert_eq!(error.copy().title, "压缩包内路径不安全");
        } else {
            // Case-sensitive filesystem: alias and ALIAS are distinct entries.
            let extracted = store.get(&request).unwrap();
            assert_eq!(
                fs::read_link(extracted.root.join("alias")).unwrap(),
                Path::new("docs/ok.md")
            );
            if variant == "file" {
                assert_eq!(
                    fs::read_to_string(extracted.root.join("ALIAS")).unwrap(),
                    "PWN!"
                );
            } else {
                assert!(
                    fs::symlink_metadata(extracted.root.join("ALIAS"))
                        .unwrap()
                        .is_dir(),
                    "case-sensitive {variant}: ALIAS should be a real directory"
                );
            }
        }
    }
}

#[cfg(unix)]
#[tokio::test]
async fn walk_blocks_indirect_escapes_and_lists_links_without_following() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("root");
    fs::create_dir_all(&root).unwrap();
    let archive = root.join("walk-escape.tar.gz");
    build_tar_gz(&archive, |builder| {
        append_tar(
            builder,
            tar::EntryType::Regular,
            "docs/ok.md",
            b"# Safe entry\n",
            None,
        );
        // `sub/up -> ..` stays in root and resolves to the extraction root.
        append_tar(builder, tar::EntryType::Symlink, "sub/up", b"", Some(".."));
        // Lexically `sub/up/..` is the root, but the kernel resolves `sub/up`
        // to the root and then `..` lands in the extraction root's parent.
        append_tar(
            builder,
            tar::EntryType::Symlink,
            "peek",
            b"",
            Some("sub/up/.."),
        );
    });

    // Share one store between the direct extraction and the router so the
    // crafted tree is the one the HTTP walk serves.
    let state = state(&root);
    let extracted = state
        .archive_store()
        .get(&archive_request(&archive))
        .unwrap();
    assert_eq!(
        extracted.skipped,
        SkippedEntries::default(),
        "both links are lexically inside the archive root"
    );

    // Prove the crafted link really resolves to the extraction root's parent...
    let parent = extracted.root.parent().unwrap().to_path_buf();
    fs::write(parent.join("host-secret.txt"), "HOST SECRET").unwrap();
    assert_eq!(
        fs::read_to_string(extracted.root.join("peek/host-secret.txt")).unwrap(),
        "HOST SECRET"
    );

    // ...but the virtual walk always re-checks the canonical target against the
    // canonical extraction root, so the host file is never served.
    let router = app(state);
    for uri in [
        "/walk-escape.tar.gz/peek/",
        "/walk-escape.tar.gz/peek/host-secret.txt",
    ] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{uri}: {html}");
        assert!(!html.contains("HOST SECRET"), "{uri} leaked: {html}");
    }

    // In-root traversal through the same directory link is still allowed and
    // keeps the virtual URL prefix.
    let (status, _, html) = get_doc(&router, "/walk-escape.tar.gz/sub/up/").await;
    assert_eq!(status, StatusCode::OK, "{html}");
    assert!(
        html.contains("href=\"/walk-escape.tar.gz/sub/up/docs/\""),
        "{html}"
    );
    let (status, _, html) = get_doc(&router, "/walk-escape.tar.gz/sub/up/docs/ok.md").await;
    assert_eq!(status, StatusCode::OK, "{html}");
    assert!(html.contains("Safe entry"), "{html}");

    // Directory listings use non-following metadata: symlinks to directories
    // are link rows without a trailing slash; the trailing-slash URL redirects.
    let (_, _, listing) = get_doc(&router, "/walk-escape.tar.gz/").await;
    assert!(
        listing.contains("href=\"/walk-escape.tar.gz/peek\""),
        "{listing}"
    );
    let (_, _, listing) = get_doc(&router, "/walk-escape.tar.gz/sub/").await;
    assert!(
        listing.contains("href=\"/walk-escape.tar.gz/sub/up\""),
        "{listing}"
    );
    assert!(
        !listing.contains("href=\"/walk-escape.tar.gz/sub/up/\""),
        "{listing}"
    );
    let (status, headers, _) = get(&router, "/walk-escape.tar.gz/sub/up").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    redirected_to(header(&headers, "location"), "/walk-escape.tar.gz/sub/up/");
    let (status, _, html) = get_doc(&router, "/walk-escape.tar.gz/sub/up/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("sub/up/docs/"), "{html}");
}

#[cfg(unix)]
#[tokio::test]
async fn folder_zip_skips_symlinks_and_includes_materialized_hardlinks() {
    let root = fixture_root("ARC-04");
    let router = app(state(&root));

    // Directory page lists in-root link rows and only the ordinary skip notice.
    let (status, _, html) = get_doc(&router, "/trusted-links.tar.gz/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("href=\"/trusted-links.tar.gz/alias.md\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/trusted-links.tar.gz/hard-copy.md\""),
        "{html}"
    );
    assert!(
        html.contains("已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。"),
        "{html}"
    );
    assert!(!html.contains("archive-link-notice"), "{html}");
    assert!(!html.contains("链接文件已按信任模式处理"), "{html}");
    assert!(html.contains("archive-notice"), "{html}");

    // Directory symlinks are listed without a trailing slash (non-follow
    // metadata) and still navigate into their in-root target.
    let (status, _, html) = get_doc(&router, "/trusted-links.tar.gz/docs/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("href=\"/trusted-links.tar.gz/docs/sub-link\""),
        "{html}"
    );
    let (status, headers, _) = get(&router, "/trusted-links.tar.gz/docs/sub-link").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    redirected_to(
        header(&headers, "location"),
        "/trusted-links.tar.gz/docs/sub-link/",
    );
    let (status, _, html) = get_doc(&router, "/trusted-links.tar.gz/docs/sub-link/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("x.md"), "{html}");

    // Folder zip is built from the extracted cache; symlinks (including
    // directory links) are skipped while materialized hardlinks are regular
    // files and stay included.
    let (status, headers, body) = get(&router, "/trusted-links.tar.gz/docs/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("docs.zip"));
    let names = zip_names(&body);
    for entry in ["docs/", "docs/ok.md", "docs/note.txt", "docs/sub/x.md"] {
        assert!(
            names.contains(&entry.to_string()),
            "missing {entry}: {names:?}"
        );
    }
    for absent in ["docs/sub-link", "docs/sub-link/", "docs/rel.md"] {
        assert!(
            !names.iter().any(|name| name.contains(absent)),
            "symlink {absent} leaked into folder zip: {names:?}"
        );
    }

    let (status, _, body) = get(&router, "/trusted-links.tar.gz/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    let names = zip_names(&body);
    assert!(
        names.contains(&"trusted-links.tar.gz/hard-copy.md".to_string()),
        "hardlink materialized as a regular file is included: {names:?}"
    );
    for absent in [
        "trusted-links.tar.gz/alias.md",
        "trusted-links.tar.gz/host-link",
        "trusted-links.tar.gz/escape-link",
        "trusted-links.tar.gz/docs/sub-link",
        "trusted-links.tar.gz/docs/rel.md",
    ] {
        assert!(
            !names.contains(&absent.to_string()),
            "symlink {absent}: {names:?}"
        );
    }

    let (status, _, body) = get(&router, "/links.tar.gz/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    let names = zip_names(&body);
    assert!(
        names.contains(&"links.tar.gz/link-hard".to_string()),
        "{names:?}"
    );
    for absent in [
        "links.tar.gz/link-sym",
        "links.tar.gz/escape-link",
        "links.tar.gz/pipe",
        "links.tar.gz/dev-null",
        "links.tar.gz/block-dev",
    ] {
        assert!(
            !names.contains(&absent.to_string()),
            "skipped {absent}: {names:?}"
        );
    }
}

#[tokio::test]
async fn notices_merge_skipped_entries_and_depth_without_link_hints() {
    let root = fixture_root("ARC-04");
    let router = app(state(&root));

    // Pure counter/notice merging for nested layers.
    let skipped = SkippedEntries {
        symlinks: 1,
        hardlinks: 2,
        special: 1,
    }
    .merged(SkippedEntries {
        symlinks: 1,
        hardlinks: 0,
        special: 0,
    });
    assert_eq!(skipped.total(), 5);
    assert_eq!(
        skipped.notice().as_deref(),
        Some("已跳过 5 个无法处理的文件（链接文件 4、特殊文件 1）；其余内容可正常预览。")
    );
    assert!(SkippedEntries::default().notice().is_none());

    // Nested page: skipped counts aggregate across layers and merge with the
    // depth-limit notice in the same marker (2 items); no Trust link hint.
    let (status, _, html) = get_doc(&router, "/all-notices.zip/inner.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("archive-notices-count\" aria-hidden=\"true\">2<"),
        "{html}"
    );
    for needle in [
        "已跳过部分条目",
        "已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。",
        "已达到最深嵌套层",
        "已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。",
    ] {
        assert!(html.contains(needle), "missing {needle}: {html}");
    }
    let skip_at = html.find("已跳过部分条目").unwrap();
    let depth_at = html.find("已达到最深嵌套层").unwrap();
    assert!(skip_at < depth_at, "notice order");
    assert!(
        html.contains("archive-notice archive-depth-notice"),
        "{html}"
    );
    assert!(!html.contains("archive-link-notice"), "{html}");
    assert!(!html.contains("链接文件已按信任模式处理"), "{html}");
    // At the limit next.zip is an ordinary download row, ok.md keeps extract.
    assert!(
        !html.contains("<a class=\"nm\" href=\"/all-notices.zip/inner.zip/next.zip\" title=\"next.zip\" data-loading-scene")
    );
    assert!(html.contains("data-loading-scene=\"extract\""), "{html}");

    // Outer root shows only the aggregated skip notice (1 item).
    let (status, _, html) = get_doc(&router, "/all-notices.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("已跳过 1 个无法处理的文件（链接文件 1）"),
        "{html}"
    );
    assert!(
        html.contains("archive-notices-count\" aria-hidden=\"true\">1<"),
        "{html}"
    );
    assert!(!html.contains("archive-depth-notice"), "{html}");
    assert!(!html.contains("archive-link-notice"), "{html}");

    for uri in [
        "/all-notices.zip/outer-link",
        "/all-notices.zip/inner.zip/inner-link",
        "/all-notices.zip/inner.zip/inner-pipe",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn tar_xz_and_7z_fixtures_obey_the_same_containment_rule() {
    let root = fixture_root("ARC-04");
    let router = app(state(&root));

    for (name, notice) in [
        (
            "links.tar.xz",
            "已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。",
        ),
        (
            "links.7z",
            "已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。",
        ),
        (
            "trusted-links.tar.xz",
            "已跳过 6 个无法处理的文件（链接文件 3、特殊文件 3）；其余内容可正常预览。",
        ),
        (
            "trusted-links.7z",
            "已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。",
        ),
    ] {
        let (status, _, html) = get_doc(&router, &format!("/{name}/")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert!(html.contains(notice), "{name}: {html}");
        assert!(html.contains("class=\"archive-notice\""), "{name}: {html}");
        assert!(!html.contains("archive-link-notice"), "{name}");
        assert!(!html.contains("链接文件已按信任模式处理"), "{name}");
        assert!(
            html.contains(&format!("href=\"/{name}/docs/\"")),
            "{name}: root lists the docs directory: {html}"
        );
    }

    // In-root links and hardlinks are browsable in every container.
    for (uri, needle) in [
        ("/links.tar.xz/link-hard", "Safe entry"),
        ("/links.7z/docs/ok.md", "Safe entry"),
        ("/trusted-links.tar.xz/alias.md", "Safe entry"),
        ("/trusted-links.tar.xz/docs/rel.md", "Safe entry"),
        ("/trusted-links.7z/alias.md", "Safe entry"),
    ] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(html.contains(needle), "{uri}: {html}");
    }
    for (uri, needle) in [
        ("/trusted-links.tar.xz/docs/sub-link/", "x.md"),
        ("/trusted-links.7z/docs/sub-link/", "x.md"),
    ] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(html.contains(needle), "{uri}: {html}");
    }

    // Absolute and escaping targets plus specials stay 404 everywhere.
    for uri in [
        "/links.tar.xz/link-sym",
        "/links.tar.xz/escape-link",
        "/links.tar.xz/pipe",
        "/links.7z/leak",
        "/links.7z/escape-link",
        "/links.7z/pipe",
        "/trusted-links.tar.xz/host-link",
        "/trusted-links.tar.xz/escape-link",
        "/trusted-links.tar.xz/missing-hard",
        "/trusted-links.7z/host-link",
        "/trusted-links.7z/escape-link",
        "/trusted-links.7z/pipe",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    // Nested directory pages repeat the aggregated skip notice.
    let (status, _, html) = get_doc(&router, "/links.tar.xz/docs/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）"),
        "{html}"
    );
    assert!(html.contains("docs/ok.md"), "{html}");
}
