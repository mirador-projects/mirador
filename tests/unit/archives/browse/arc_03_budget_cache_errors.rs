//! ARC-03: budgets, extraction cache, password cache keys and error
//! classification.

use super::support::*;

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Barrier};
use std::time::Duration;
#[cfg(unix)]
use std::time::SystemTime;

use axum::http::StatusCode;
use clap::Parser;
use mirador::archive::{ArchiveErrorKind, ArchiveStore};
use mirador::cli::Cli;
use mirador::limits::ArchiveLimits;

fn ten_byte_zip(path: &Path) {
    write_simple_zip(path, &[("x.txt", b"hello"), ("y.txt", b"world")]);
}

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

#[test]
fn limits_defaults_are_stable_and_zero_or_bad_depth_is_rejected() {
    let cli = Cli::try_parse_from(["mirador"]).unwrap();
    assert_eq!(cli.archive_max_depth, 2);
    assert_eq!(cli.archive_max_bytes, "200M");
    assert_eq!(cli.archive_max_extracted_bytes, "1G");
    assert_eq!(cli.archive_max_entries, 20_000);
    assert_eq!(cli.archive_max_entry_bytes, "100M");
    assert_eq!(cli.archive_cache_bytes, "4G");
    let limits = cli.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 200 * 1024 * 1024);
    assert_eq!(limits.archive.max_extracted_bytes, 1024 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 20_000);
    assert_eq!(limits.archive.max_entry_bytes, 100 * 1024 * 1024);
    assert_eq!(limits.archive.cache_bytes, 4 * 1024 * 1024 * 1024);

    for depth in 1..=5 {
        let cli =
            Cli::try_parse_from(["mirador", "--archive-max-depth", &depth.to_string()]).unwrap();
        assert_eq!(cli.archive_max_depth, depth);
    }
    for bad in ["0", "6", "abc", "-1"] {
        assert!(
            Cli::try_parse_from(["mirador", "--archive-max-depth", bad]).is_err(),
            "{bad}"
        );
    }

    for (args, expected) in [
        (vec!["--archive-max-bytes", "0"], "压缩包最大体积"),
        (
            vec!["--archive-max-extracted-bytes", "0"],
            "压缩包解压后总量",
        ),
        (vec!["--archive-max-entries", "0"], "压缩包最多条目数"),
        (vec!["--archive-max-entry-bytes", "0"], "压缩包单条目大小"),
        (vec!["--archive-cache-bytes", "0"], "压缩包解压缓存"),
        (vec!["--archive-max-bytes", "bad"], "archive-max-bytes"),
    ] {
        let mut argv = vec!["mirador"];
        argv.extend(args.iter().copied());
        let cli = Cli::try_parse_from(argv).unwrap();
        let error = cli
            .limits()
            .expect_err("invalid limits must be rejected")
            .to_string();
        assert!(error.contains(expected), "{args:?}: {error}");
    }

    let cli = Cli::try_parse_from([
        "mirador",
        "--archive-max-bytes",
        "150M",
        "--archive-max-extracted-bytes",
        "2G",
        "--archive-max-entries",
        "1234",
        "--archive-max-entry-bytes",
        "50M",
        "--archive-cache-bytes",
        "3G",
    ])
    .unwrap();
    let limits = cli.limits().unwrap();
    assert_eq!(limits.archive.max_bytes, 150 * 1024 * 1024);
    assert_eq!(limits.archive.max_extracted_bytes, 2 * 1024 * 1024 * 1024);
    assert_eq!(limits.archive.max_entries, 1234);
    assert_eq!(limits.archive.max_entry_bytes, 50 * 1024 * 1024);
    assert_eq!(limits.archive.cache_bytes, 3 * 1024 * 1024 * 1024);
}

#[test]
fn configured_budgets_are_enforced_with_exact_messages() {
    let dir = tempfile::tempdir().unwrap();
    let zip_path = dir.path().join("two.zip");
    write_simple_zip(&zip_path, &[("a.txt", b"hello"), ("b.txt", b"world")]);
    let request = archive_request(&zip_path);

    let cases = [
        (
            ArchiveLimits {
                max_bytes: 1,
                ..Default::default()
            },
            "压缩包超过 1 字节 上限",
        ),
        (
            ArchiveLimits {
                max_entries: 1,
                ..Default::default()
            },
            "压缩包条目超过 1 个",
        ),
        (
            ArchiveLimits {
                max_entry_bytes: 3,
                ..Default::default()
            },
            "压缩包单个条目超过 3 字节 上限",
        ),
        (
            ArchiveLimits {
                max_extracted_bytes: 6,
                ..Default::default()
            },
            "压缩包解压后超过 6 字节 上限",
        ),
    ];
    for (limits, expected) in cases {
        let error = ArchiveStore::with_limits(limits).get(&request).unwrap_err();
        assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{expected}");
        assert!(error.is_too_large(), "{expected}");
        assert!(error.message.contains(expected), "{error}");
        assert_eq!(error.copy().title, "压缩包超出资源限制");
        assert_eq!(error.copy().message, error.message);
        assert!(
            error.copy().advice.contains("资源限制"),
            "{:?}",
            error.copy()
        );
    }

    // Exact limits pass and report actual entries/bytes.
    let extracted = ArchiveStore::with_limits(ArchiveLimits {
        max_bytes: request.size,
        max_extracted_bytes: 10,
        max_entries: 2,
        max_entry_bytes: 5,
        cache_bytes: 1024,
    })
    .get(&request)
    .unwrap();
    assert_eq!(extracted.entries, 2);
    assert_eq!(extracted.bytes, 10);

    // The fixture sample.zip is used by the integration budget matrix; assert
    // the same limits produce the same concrete messages before HTTP wrapping.
    let sample = fixture_root("ARC-03").join("sample.zip");
    let sample_request = archive_request(&sample);
    for (limits, expected) in [
        (
            ArchiveLimits {
                max_bytes: 100,
                ..Default::default()
            },
            "压缩包超过 100 字节 上限",
        ),
        (
            ArchiveLimits {
                max_entries: 2,
                ..Default::default()
            },
            "压缩包条目超过 2 个",
        ),
        (
            ArchiveLimits {
                max_entry_bytes: 30,
                ..Default::default()
            },
            "压缩包单个条目超过 30 字节 上限",
        ),
        (
            ArchiveLimits {
                max_extracted_bytes: 300,
                ..Default::default()
            },
            "压缩包解压后超过 300 字节 上限",
        ),
    ] {
        let error = ArchiveStore::with_limits(limits)
            .get(&sample_request)
            .unwrap_err();
        assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{expected}");
        assert!(error.message.contains(expected), "{error}");
    }
    let ok = ArchiveStore::with_limits(ArchiveLimits {
        max_bytes: sample_request.size,
        max_extracted_bytes: 877,
        max_entries: 5,
        max_entry_bytes: 263,
        cache_bytes: 1024 * 1024,
    })
    .get(&sample_request)
    .unwrap();
    assert_eq!((ok.entries, ok.bytes), (5, 877));
}

#[test]
fn entry_counting_includes_directories_links_but_not_root_or_extension_headers() {
    let dir = tempfile::tempdir().unwrap();

    // Tar: root "./" is skipped; directory, file, links and FIFO all count.
    let count_tar = dir.path().join("count.tar");
    {
        let file = fs::File::create(&count_tar).unwrap();
        let mut builder = tar::Builder::new(file);
        append_tar(&mut builder, tar::EntryType::Directory, "./", b"", None);
        append_tar(&mut builder, tar::EntryType::Directory, "docs/", b"", None);
        append_tar(
            &mut builder,
            tar::EntryType::Regular,
            "docs/a.txt",
            b"a\n",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::Symlink,
            "link-sym",
            b"",
            Some("docs/a.txt"),
        );
        append_tar(
            &mut builder,
            tar::EntryType::Link,
            "link-hard",
            b"",
            Some("docs/a.txt"),
        );
        append_tar(&mut builder, tar::EntryType::Fifo, "pipe", b"", None);
        builder.finish().unwrap();
    }
    let store = ArchiveStore::new();
    let extracted = store.get(&archive_request(&count_tar)).unwrap();
    assert_eq!(extracted.entries, 5, "root ./ must not be counted");
    let expected_skipped = if cfg!(unix) {
        mirador::archive::SkippedEntries {
            symlinks: 0,
            hardlinks: 0,
            special: 1,
        }
    } else {
        // Windows cannot create Unix symlinks; the in-root link is skipped.
        mirador::archive::SkippedEntries {
            symlinks: 1,
            hardlinks: 0,
            special: 1,
        }
    };
    assert_eq!(
        extracted.skipped, expected_skipped,
        "in-root links materialize on Unix; the FIFO is always skipped"
    );
    assert!(extracted.root.join("docs/a.txt").is_file());
    #[cfg(unix)]
    assert!(
        fs::symlink_metadata(extracted.root.join("link-sym"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
    #[cfg(not(unix))]
    assert!(fs::symlink_metadata(extracted.root.join("link-sym")).is_err());
    assert!(
        fs::symlink_metadata(extracted.root.join("link-hard"))
            .unwrap()
            .file_type()
            .is_file()
    );

    // ZIP: explicit directory entries count too.
    let zip_path = dir.path().join("dirs.zip");
    {
        let file = fs::File::create(&zip_path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        writer
            .add_directory("docs/", options.unix_permissions(0o755))
            .unwrap();
        writer.start_file("docs/a.txt", options).unwrap();
        writer.write_all(b"a\n").unwrap();
        writer.finish().unwrap();
    }
    let extracted = store.get(&archive_request(&zip_path)).unwrap();
    assert_eq!(extracted.entries, 2);

    // GNU long name/link headers are protocol metadata: the long name entry
    // and its member are walked as one file, and the long link header is not
    // counted separately from its symlink member.
    let gnu_tar = dir.path().join("gnu-long.tar");
    {
        let file = fs::File::create(&gnu_tar).unwrap();
        let mut builder = tar::Builder::new(file);
        append_tar(
            &mut builder,
            tar::EntryType::GNULongName,
            "././@LongLink",
            b"file.txt\0",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::Regular,
            "file.txt",
            b"payload",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::GNULongLink,
            "././@LongLink",
            b"file.txt\0",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::Symlink,
            "link",
            b"",
            Some("file.txt"),
        );
        builder.finish().unwrap();
    }
    let extracted = store.get(&archive_request(&gnu_tar)).unwrap();
    assert_eq!(extracted.entries, 2, "long headers are not entries");
    assert_eq!(extracted.bytes, 7);
    assert_eq!(
        fs::read_to_string(extracted.root.join("file.txt")).unwrap(),
        "payload"
    );
    if cfg!(unix) {
        assert_eq!(
            extracted.skipped,
            mirador::archive::SkippedEntries::default(),
            "the in-root link materializes instead of being skipped"
        );
        assert_eq!(
            fs::read_link(extracted.root.join("link")).unwrap(),
            Path::new("file.txt")
        );
    } else {
        assert_eq!(
            extracted.skipped,
            mirador::archive::SkippedEntries {
                symlinks: 1,
                ..Default::default()
            },
            "Windows cannot create Unix symlinks"
        );
    }

    // PAX global/local headers are metadata too; the member is the only entry.
    let pax_tar = dir.path().join("pax-metadata.tar");
    {
        let file = fs::File::create(&pax_tar).unwrap();
        let mut builder = tar::Builder::new(file);
        append_tar(
            &mut builder,
            tar::EntryType::XGlobalHeader,
            "pax_global_header",
            b"comment=global\n",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::XHeader,
            "PaxHeaders/file",
            b"path=file.txt\n",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::Regular,
            "file.txt",
            b"payload",
            None,
        );
        builder.finish().unwrap();
    }
    let extracted = store.get(&archive_request(&pax_tar)).unwrap();
    assert_eq!(extracted.entries, 1, "PAX headers are not entries");
    assert_eq!(extracted.bytes, 7);
    assert_eq!(
        fs::read_to_string(extracted.root.join("file.txt")).unwrap(),
        "payload"
    );
}

#[test]
fn declared_sizes_are_checked_and_mismatches_stay_classified_errors() {
    let root = fixture_root("ARC-03");
    let store = ArchiveStore::new();

    // big.tar declares 100 MB + 1 in its header while the file is truncated:
    // the declared size is rejected before any read/write.
    let outer = store
        .get(&archive_request(&root.join("nested-budget.zip")))
        .unwrap();
    let big_tar = outer.root.join("big.tar");
    let error = store.get(&archive_request(&big_tar)).unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{error}");
    assert!(
        error.message.contains("压缩包单个条目超过 100 MB 上限"),
        "{error}"
    );

    // A ZIP whose declared uncompressed size (2) is smaller than the actual
    // stream is rejected by the decoder; it is an error, never a partial file.
    let error = store
        .get(&archive_request(&root.join("underdeclared.zip")))
        .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::Other, "{error}");
    assert!(
        error.message.contains("解压写入失败")
            || error.message.contains("declared uncompressed size"),
        "{error}"
    );
    let copy = error.copy();
    assert_eq!(copy.title, "无法预览压缩包");
    assert!(!copy.message.contains("declared"), "{:?}", copy.message);
    assert!(!copy.message.contains("解压写入失败"), "{:?}", copy.message);
}

#[test]
fn duplicate_paths_are_rejected_for_tar_and_deduplicated_by_the_zip_decoder() {
    let root = fixture_root("ARC-03");
    let store = ArchiveStore::new();

    let error = store
        .get(&archive_request(&root.join("duplicate.tar")))
        .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::Other, "{error}");
    assert!(error.message.contains("压缩包包含重复路径"), "{error}");
    let copy = error.copy();
    assert_eq!(copy.title, "压缩包内路径不安全");
    assert_eq!(copy.message, "压缩包包含重复路径");
    assert!(copy.advice.contains("重新打包"), "{:?}", copy.advice);

    // zip 9 deduplicates duplicate names while reading (last entry wins), so
    // the archive extracts instead of tripping the duplicate-path guard. This
    // is recorded as a known boundary in ARC-03's spec.
    let extracted = store
        .get(&archive_request(&root.join("duplicate.zip")))
        .unwrap();
    assert_eq!(extracted.entries, 2);
    assert_eq!(
        fs::read_to_string(extracted.root.join("dup.txt")).unwrap(),
        "second\n"
    );
    assert_eq!(
        fs::read_to_string(extracted.root.join("ok.txt")).unwrap(),
        "ok\n"
    );

    // Case-only duplicates: the guard lowercases keys on Windows only; on a
    // case-insensitive filesystem the later entry overwrites the same file.
    let dir = tempfile::tempdir().unwrap();
    let case_tar = dir.path().join("case.tar");
    {
        let file = fs::File::create(&case_tar).unwrap();
        let mut builder = tar::Builder::new(file);
        append_tar(
            &mut builder,
            tar::EntryType::Regular,
            "Case.txt",
            b"first\n",
            None,
        );
        append_tar(
            &mut builder,
            tar::EntryType::Regular,
            "case.txt",
            b"second\n",
            None,
        );
        builder.finish().unwrap();
    }
    let case_request = archive_request(&case_tar);
    if cfg!(windows) {
        let error = store.get(&case_request).unwrap_err();
        assert!(error.message.contains("重复路径"), "{error}");
    } else {
        let extracted = store.get(&case_request).unwrap();
        assert_eq!(extracted.entries, 2);
        let probe = dir.path().join("case-probe");
        fs::write(&probe, "x").unwrap();
        let case_insensitive = probe.with_file_name("CASE-PROBE").exists();
        if case_insensitive {
            assert_eq!(
                fs::read_to_string(extracted.root.join("Case.txt")).unwrap(),
                "second\n"
            );
        } else {
            assert_eq!(
                fs::read_to_string(extracted.root.join("Case.txt")).unwrap(),
                "first\n"
            );
            assert_eq!(
                fs::read_to_string(extracted.root.join("case.txt")).unwrap(),
                "second\n"
            );
        }
    }
}

#[test]
fn cache_keys_cover_path_mtime_size_and_password() {
    let dir = tempfile::tempdir().unwrap();
    let store = ArchiveStore::new();
    let zip_a = dir.path().join("a.zip");
    ten_byte_zip(&zip_a);
    let request = archive_request(&zip_a);

    let first = store.get(&request).unwrap();
    let second = store.get(&request).unwrap();
    assert!(
        Arc::ptr_eq(&first, &second),
        "unchanged request reuses the Arc"
    );
    assert_eq!((first.entries, first.bytes), (2, 10));

    // mtime and size are part of the key even when the path is unchanged.
    let mut newer = request.clone();
    newer.mtime = request.mtime + Duration::from_secs(2);
    let extracted = store.get(&newer).unwrap();
    assert!(!Arc::ptr_eq(&first, &extracted), "mtime change re-extracts");
    let mut resized = request.clone();
    resized.size = request.size + 1;
    let extracted = store.get(&resized).unwrap();
    assert!(!Arc::ptr_eq(&first, &extracted), "size change re-extracts");

    // A different path never shares an extraction, even with identical bytes.
    let zip_b = dir.path().join("b.zip");
    fs::copy(&zip_a, &zip_b).unwrap();
    let other = store.get(&archive_request(&zip_b)).unwrap();
    assert!(!Arc::ptr_eq(&first, &other));

    // The cache key has no link-policy dimension: the unified archive-root
    // containment rule reuses one extracted tree for each archive.
    let links = fixture_root("ARC-03").join("links.tar.gz");
    let link_request = archive_request(&links);
    let link_tree = store.get(&link_request).unwrap();
    assert!(Arc::ptr_eq(&link_tree, &store.get(&link_request).unwrap()));
    assert!(
        fs::symlink_metadata(link_tree.root.join("link-sym")).is_err(),
        "absolute links stay skipped"
    );

    // Password fingerprints scope encrypted trees; no plaintext password is
    // stored in a root path or error message.
    let encrypted = fixture_root("ARC-03").join("encrypted.zip");
    let encrypted_request = archive_request(&encrypted);
    assert_eq!(
        store.get(&encrypted_request).unwrap_err().kind,
        ArchiveErrorKind::PasswordRequired
    );
    let wrong = store
        .get_with_password(&encrypted_request, "wrong-one")
        .unwrap_err();
    assert_eq!(wrong.kind, ArchiveErrorKind::BadPassword);
    assert!(!wrong.message.contains("wrong-one"), "{wrong}");
    let right = store
        .get_with_password(&encrypted_request, "secret")
        .unwrap();
    assert!(!right.root.to_string_lossy().contains("secret"));
    assert!(Arc::ptr_eq(
        &right,
        &store
            .get_with_password(&encrypted_request, "secret")
            .unwrap()
    ));
    assert_eq!(
        store
            .get_with_password(&encrypted_request, "wrong-two")
            .unwrap_err()
            .kind,
        ArchiveErrorKind::BadPassword
    );
    assert!(
        store.get(&encrypted_request).is_err(),
        "no password never populates the cache"
    );
    // The same password reuses the cached tree through get_with_access.
    let same = store
        .get_with_access(&encrypted_request, Some("secret"))
        .unwrap();
    assert!(Arc::ptr_eq(&right, &same));
}

#[test]
fn cache_reuses_until_files_or_extracted_roots_change() {
    let dir = tempfile::tempdir().unwrap();
    let store = ArchiveStore::new();

    // Rewriting the archive file changes its size/mtime and re-extracts.
    let zip_path = dir.path().join("rewrite.zip");
    write_simple_zip(&zip_path, &[("a.txt", b"one")]);
    let first = store.get(&archive_request(&zip_path)).unwrap();
    assert_eq!(fs::read_to_string(first.root.join("a.txt")).unwrap(), "one");
    std::thread::sleep(Duration::from_millis(8));
    write_simple_zip(&zip_path, &[("a.txt", b"changed-content")]);
    let third = store.get(&archive_request(&zip_path)).unwrap();
    assert!(!Arc::ptr_eq(&first, &third), "changed archive re-extracts");
    assert_eq!(
        fs::read_to_string(third.root.join("a.txt")).unwrap(),
        "changed-content"
    );

    // An inner archive changed inside the extraction cache invalidates its own
    // row by path/mtime/size, and a changed outer archive moves the inner path.
    let outer_path = dir.path().join("outer.zip");
    let inner_one = zip_bytes(&[("inner.txt", b"one")]);
    let inner_two = zip_bytes(&[("inner.txt", b"two-two-two")]);
    let outer_one = zip_bytes(&[("outer.txt", b"outer"), ("inner.zip", &inner_one)]);
    fs::write(&outer_path, &outer_one).unwrap();
    let outer = store.get(&archive_request(&outer_path)).unwrap();
    let inner_path = outer.root.join("inner.zip");
    let inner_request = archive_request(&inner_path);
    let inner = store.get(&inner_request).unwrap();
    assert_eq!(
        fs::read_to_string(inner.root.join("inner.txt")).unwrap(),
        "one"
    );

    std::thread::sleep(Duration::from_millis(8));
    fs::write(&inner_path, &inner_two).unwrap();
    let changed_inner = store.get(&archive_request(&inner_path)).unwrap();
    assert!(!Arc::ptr_eq(&inner, &changed_inner));
    assert_eq!(
        fs::read_to_string(changed_inner.root.join("inner.txt")).unwrap(),
        "two-two-two"
    );

    std::thread::sleep(Duration::from_millis(8));
    let inner_three = zip_bytes(&[("inner.txt", b"three")]);
    let outer_two = zip_bytes(&[("outer.txt", b"outer-two"), ("inner.zip", &inner_three)]);
    fs::write(&outer_path, &outer_two).unwrap();
    let outer_changed = store.get(&archive_request(&outer_path)).unwrap();
    assert!(!Arc::ptr_eq(&outer, &outer_changed));
    let inner_after = store
        .get(&archive_request(&outer_changed.root.join("inner.zip")))
        .unwrap();
    assert!(!Arc::ptr_eq(&inner, &inner_after));
    assert_eq!(
        fs::read_to_string(inner_after.root.join("inner.txt")).unwrap(),
        "three"
    );

    // A cache row whose extraction root was removed is re-extracted, never a
    // permanent 404.
    let gone_path = dir.path().join("gone.zip");
    write_simple_zip(&gone_path, &[("gone.txt", b"gone")]);
    let gone = store.get(&archive_request(&gone_path)).unwrap();
    let gone_root = gone.root.clone();
    fs::remove_dir_all(&gone_root).unwrap();
    let again = store.get(&archive_request(&gone_path)).unwrap();
    assert!(!Arc::ptr_eq(&gone, &again));
    assert!(again.root.is_dir());
    assert_eq!(
        fs::read_to_string(again.root.join("gone.txt")).unwrap(),
        "gone"
    );
}

#[test]
fn cache_lru_evicts_oldest_unused_entries_and_protects_active_readers() {
    let dir = tempfile::tempdir().unwrap();
    let paths: Vec<_> = ["a", "b", "c"]
        .iter()
        .map(|name| {
            let path = dir.path().join(format!("{name}.zip"));
            ten_byte_zip(&path);
            path
        })
        .collect();
    let requests: Vec<_> = paths.iter().map(|path| archive_request(path)).collect();
    let limits = ArchiveLimits {
        cache_bytes: 20,
        ..Default::default()
    };

    // LRU order: A touched after B, so C evicts B while keeping A and C.
    let store = ArchiveStore::with_limits(limits);
    let a_root = store.get(&requests[0]).unwrap().root.clone();
    let b_root = store.get(&requests[1]).unwrap().root.clone();
    let _touch = store.get(&requests[0]).unwrap();
    let _c = store.get(&requests[2]).unwrap();
    assert!(a_root.exists(), "recently used A stays");
    assert!(!b_root.exists(), "least recently used B is evicted");
    assert!(store.get(&requests[2]).unwrap().root.exists());

    // An active reader pins its tree: A is held while C is inserted, so the
    // evictor skips A and removes B instead.
    let store = ArchiveStore::with_limits(limits);
    let a = store.get(&requests[0]).unwrap();
    let a_root = a.root.clone();
    let b_root = store.get(&requests[1]).unwrap().root.clone();
    let b = store.get(&requests[1]).unwrap();
    drop(b);
    let c = store.get(&requests[2]).unwrap();
    assert!(a_root.exists(), "held A survives eviction");
    assert!(!b_root.exists(), "unheld B is evicted");
    assert!(c.root.exists());
    drop(a);
    drop(c);

    // A single entry may exceed the cache budget: it stays cached (and is
    // reused) until another entry forces eviction down to one.
    let tiny = ArchiveLimits {
        cache_bytes: 1,
        ..Default::default()
    };
    let store = ArchiveStore::with_limits(tiny);
    let first = store.get(&requests[0]).unwrap();
    let a_root = first.root.clone();
    let again = store.get(&requests[0]).unwrap();
    assert!(
        Arc::ptr_eq(&first, &again),
        "oversized single entry is still reused"
    );
    assert!(a_root.exists());
    drop(first);
    drop(again);
    let b = store.get(&requests[1]).unwrap();
    assert!(!a_root.exists(), "adding a second entry evicts the old one");
    assert!(b.root.exists());
    assert_eq!(store.get(&requests[1]).unwrap().root, b.root);
}

#[test]
fn concurrent_first_extraction_shares_one_tree() {
    let dir = tempfile::tempdir().unwrap();
    let zip_path = dir.path().join("concurrent.zip");
    ten_byte_zip(&zip_path);
    let request = archive_request(&zip_path);
    let store = ArchiveStore::new();
    let barrier = Arc::new(Barrier::new(8));

    let results = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let store = store.clone();
                let request = request.clone();
                let barrier = barrier.clone();
                scope.spawn(move || {
                    barrier.wait();
                    store.get(&request)
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect::<Vec<_>>()
    });

    let mut arcs = Vec::new();
    for result in results {
        arcs.push(result.expect("concurrent extraction succeeds"));
    }
    for arc in &arcs[1..] {
        assert!(
            Arc::ptr_eq(&arcs[0], arc),
            "all threads share one extraction"
        );
    }
    assert_eq!(
        fs::read_to_string(arcs[0].root.join("x.txt")).unwrap(),
        "hello"
    );
}

#[cfg(unix)]
#[test]
fn extraction_roots_are_private_and_owner_locks_guard_24h_cleanup() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let zip_path = dir.path().join("perms.zip");
    write_simple_zip(&zip_path, &[("a.txt", b"hello")]);
    let request = archive_request(&zip_path);
    let store = ArchiveStore::new();
    let extracted = store.get(&request).unwrap();

    // The per-process temp root and the per-archive extraction directory are
    // both 0700; the owner lock lives in the temp root and is held.
    assert_eq!(
        fs::metadata(&extracted.root).unwrap().permissions().mode() & 0o777,
        0o700,
        "entry root must be 0700"
    );
    let temp_root = extracted.root.parent().unwrap();
    assert!(
        temp_root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("mirador-archive-"),
        "temp root prefix: {}",
        temp_root.display()
    );
    // The process temp root itself is created by tempfile (0755 under the
    // default umask on macOS), while every per-archive extraction directory is
    // created with create_private_dir(0700); the owner lock lives in the root.
    let lock_path = temp_root.join(".mirador-owner.lock");
    assert!(lock_path.is_file());
    let probe = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&lock_path)
        .unwrap();
    assert!(
        probe.try_lock().is_err(),
        "the owner lock is held while the store is alive"
    );

    // 24h cleanup: stale unlocked roots are removed, fresh and actively locked
    // roots survive (the lock is probed only after the age check).
    let base = std::env::temp_dir();
    let pid = std::process::id();
    let active = base.join(format!("mirador-archive-arc03-active-{pid}"));
    let stale = base.join(format!("mirador-archive-arc03-stale-{pid}"));
    let recent = base.join(format!("mirador-archive-arc03-recent-{pid}"));
    let old = SystemTime::now() - Duration::from_secs(48 * 60 * 60);
    for dir in [&active, &stale, &recent] {
        let _ = fs::remove_dir_all(dir);
        fs::create_dir_all(dir).unwrap();
    }
    let active_lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(active.join(".mirador-owner.lock"))
        .unwrap();
    active_lock.try_lock().unwrap();
    for dir in [&active, &stale, &recent] {
        fs::File::open(dir).unwrap().set_modified(old).unwrap();
    }
    // Recent means < 24h: restore its mtime to now.
    fs::File::open(&recent)
        .unwrap()
        .set_modified(SystemTime::now())
        .unwrap();

    // A fresh store's first extraction runs the stale-root cleanup.
    let cleanup_store = ArchiveStore::new();
    let cleaned = cleanup_store.get(&request).unwrap();
    assert!(cleaned.root.is_dir());
    assert!(
        active.exists(),
        "actively locked owner root survives cleanup"
    );
    assert!(!stale.exists(), "stale unlocked root is removed");
    assert!(recent.exists(), "fresh root is never treated as stale");

    drop(active_lock);
    let _ = fs::remove_dir_all(&active);
    let _ = fs::remove_dir_all(&recent);
}

#[test]
fn error_copy_classifies_every_archive_failure_and_redacts_decoder_text() {
    let root = fixture_root("ARC-03");
    let store = ArchiveStore::new();

    let cases: [(&str, &str, &str, &str, &str); 7] = [
        (
            "high-dict.tar.xz",
            "压缩包超出资源限制",
            "压缩包解压所需的内存超过了当前限制。",
            "资源限制",
            "mem_limit",
        ),
        (
            "encrypted-multidisk.zip",
            "暂不支持分卷压缩包",
            "这个压缩包由多个分卷组成，当前只能预览单个完整压缩包。",
            "合并为一个完整压缩包",
            "Multi-disk",
        ),
        (
            "encrypted-corrupt.zip",
            "压缩包已损坏或不完整",
            "压缩包的目录或数据不完整，无法读取。",
            "重新下载或重新打包",
            "Could not find EOCD",
        ),
        (
            "broken.zip",
            "压缩包已损坏或不完整",
            "压缩包的目录或数据不完整，无法读取。",
            "重新下载或重新打包",
            "invalid Zip archive",
        ),
        (
            "broken.tar.gz",
            "压缩包已损坏或不完整",
            "压缩包的目录或数据不完整，无法读取。",
            "重新下载或重新打包",
            "invalid gzip header",
        ),
        (
            "unsupported-version.7z",
            "暂不支持这种压缩格式",
            "这个压缩包使用了当前不支持的格式或压缩方式。",
            "改用 ZIP、tar 或 7z",
            "UnsupportedVersion",
        ),
        (
            "garbage.7z",
            "无法预览压缩包",
            "解压或读取这个压缩包时遇到了问题。",
            "确认压缩包可以正常打开",
            "BadSignature",
        ),
    ];
    for (name, title, message, advice, raw) in cases {
        let error = store.get(&archive_request(&root.join(name))).unwrap_err();
        let copy = error.copy();
        assert_eq!(copy.title, title, "{name}: {error}");
        assert_eq!(copy.message, message, "{name}: {error}");
        assert!(copy.advice.contains(advice), "{name}: {}", copy.advice);
        assert!(error.message.contains(raw), "{name} raw: {}", error.message);
        assert!(
            !copy.message.contains(raw),
            "{name} copy leaks raw: {}",
            copy.message
        );
        assert!(!copy.advice.contains(raw), "{name} advice leaks raw");
        assert_eq!(error.kind, ArchiveErrorKind::Other, "{name}: {error}");
        assert!(!error.is_too_large(), "{name}");
    }

    // Path-safety failures echo only the guard's own wording, never entry names.
    for (name, expected) in [
        ("evil.zip", "压缩包包含越界路径"),
        ("duplicate.tar", "压缩包包含重复路径"),
    ] {
        let error = store.get(&archive_request(&root.join(name))).unwrap_err();
        let copy = error.copy();
        assert_eq!(copy.title, "压缩包内路径不安全", "{name}");
        assert_eq!(copy.message, expected, "{name}");
        assert!(copy.advice.contains("确认压缩包来源"), "{name}");
        assert!(!error.message.contains("escape.txt"), "{name}");
        assert!(!error.message.contains("dup.txt"), "{name}");
    }

    // A write through an in-root materialized symlink parent is classified as
    // a path-safety failure (the whole archive is rejected; nothing is written
    // through the link). On Windows the link cannot be materialized, so the
    // in-root write is ordinary extraction and is covered by ARC-04.
    if cfg!(unix) {
        let link_dir = tempfile::tempdir().unwrap();
        let through = link_dir.path().join("through.tar");
        {
            let file = fs::File::create(&through).unwrap();
            let mut builder = tar::Builder::new(file);
            append_tar(
                &mut builder,
                tar::EntryType::Regular,
                "docs/ok.md",
                b"# Safe entry\n",
                None,
            );
            append_tar(
                &mut builder,
                tar::EntryType::Symlink,
                "out",
                b"",
                Some("docs"),
            );
            append_tar(
                &mut builder,
                tar::EntryType::Regular,
                "out/evil.txt",
                b"PWN!",
                None,
            );
            builder.finish().unwrap();
        }
        let error = store.get(&archive_request(&through)).unwrap_err();
        assert_eq!(error.kind, ArchiveErrorKind::Other, "{error}");
        assert!(error.message.contains("经过软链接"), "{error}");
        let copy = error.copy();
        assert_eq!(copy.title, "压缩包内路径不安全");
        assert!(copy.message.contains("经过软链接"), "{:?}", copy.message);
        assert!(copy.advice.contains("确认压缩包来源"), "{:?}", copy.advice);
        let extracted = link_dir.path().join("docs").join("evil.txt");
        assert!(!extracted.exists(), "write escaped through the symlink");
    }

    // Unsupported ZIP compression method: the decoder's English message is
    // "compression method not supported", which does not match the unsupported
    // copy branch; it falls into the generic category. Recorded as a known
    // boundary in ARC-03 (raw decoder text still stays out of the page copy).
    let error = store
        .get(&archive_request(&root.join("unsupported-method.zip")))
        .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::Other, "{error}");
    assert!(
        error.message.contains("compression method not supported"),
        "{error}"
    );
    let copy = error.copy();
    assert_eq!(copy.title, "无法预览压缩包");
    assert!(!copy.message.contains("compression"), "{:?}", copy.message);

    // 7z dictionary above the 128 MiB decoder cap is rejected before decode.
    let dir = tempfile::tempdir().unwrap();
    let high = dir.path().join("high-dict.7z");
    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for &byte in data {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }
    fn write_num(out: &mut Vec<u8>, value: u64) {
        let mut first = 0u8;
        let mut mask = 0x80u8;
        let mut low = Vec::new();
        for i in 0..8u32 {
            if value < (1u64 << (7 * (i + 1))) {
                first |= (value >> (8 * i)) as u8;
                break;
            }
            first |= mask;
            mask >>= 1;
            low.push((value >> (8 * i)) as u8);
        }
        out.push(first);
        out.extend_from_slice(&low);
    }
    let mut nh = vec![
        0x01, 0x04, 0x06, 0x00, 0x01, 0x09, 0x01, 0x00, 0x07, 0x0B, 0x01, 0x00, 0x01, 0x21, 0x21,
        0x01, 0x28, 0x0C,
    ];
    write_num(&mut nh, 256 * 1024 * 1024);
    nh.extend_from_slice(&[
        0x00, 0x08, 0x00, 0x00, 0x05, 0x01, 0x11, 0x05, 0x00, 0x61, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    let mut start = [0u8; 20];
    start[0..8].copy_from_slice(&1u64.to_le_bytes());
    start[8..16].copy_from_slice(&(nh.len() as u64).to_le_bytes());
    start[16..20].copy_from_slice(&crc32(&nh).to_le_bytes());
    let start_crc = crc32(&start);
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&[0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C, 0x00, 0x04]);
    bytes.extend_from_slice(&start_crc.to_le_bytes());
    bytes.extend_from_slice(&start);
    bytes.push(0);
    bytes.extend_from_slice(&nh);
    fs::write(&high, &bytes).unwrap();
    let error = store.get(&archive_request(&high)).unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::Other, "{error}");
    assert!(
        error.message.contains("内存")
            || error.message.contains("Mem")
            || error.message.contains("memory"),
        "{error}"
    );
    let copy = error.copy();
    assert_eq!(copy.title, "压缩包超出资源限制");
    assert_eq!(copy.message, "压缩包解压所需的内存超过了当前限制。");
    assert!(!copy.message.contains("7z 解压内存"), "{:?}", copy.message);

    // Password error categories keep the password out of copy and messages.
    let encrypted = archive_request(&root.join("encrypted.zip"));
    let required = store.get(&encrypted).unwrap_err();
    assert_eq!(required.kind, ArchiveErrorKind::PasswordRequired);
    assert_eq!(required.message, "压缩包已加密，需要输入密码");
    let wrong = store.get_with_password(&encrypted, "bad-pass").unwrap_err();
    assert_eq!(wrong.kind, ArchiveErrorKind::BadPassword);
    let wrong_copy = wrong.copy();
    assert_eq!(wrong_copy.title, "密码不正确");
    assert_eq!(wrong_copy.message, "密码不正确，或加密数据已损坏。");
    assert!(
        wrong_copy.advice.contains("重新输入密码"),
        "{:?}",
        wrong_copy.advice
    );
    assert!(!wrong.message.contains("bad-pass"));
}

#[tokio::test]
async fn error_pages_and_json_hide_decoder_text_and_keep_structure() {
    let root = fixture_root("ARC-03");
    let router = app(state(&root));

    // Preview: HTML error page with title, explanation, advice and status.
    let (status, _, html) = get_doc(&router, "/high-dict.tar.xz/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (h1, body, advice, title) = error_fields(&html);
    assert_eq!(title, "压缩包超出资源限制");
    assert_eq!(h1, "压缩包超出资源限制");
    assert_eq!(body, "压缩包解压所需的内存超过了当前限制。");
    assert!(advice.contains("资源限制"), "{advice}");
    assert!(!html.contains("mem_limit"), "raw decoder text: {html}");
    assert!(!html.contains("tar.xz 条目读取失败"), "{html}");

    let (status, _, html) = get_doc(&router, "/encrypted-multidisk.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (h1, body, advice, _) = error_fields(&html);
    assert_eq!(h1, "暂不支持分卷压缩包");
    assert_eq!(
        body,
        "这个压缩包由多个分卷组成，当前只能预览单个完整压缩包。"
    );
    assert!(advice.contains("合并为一个完整压缩包"), "{advice}");
    for raw in [
        "Multi-disk",
        "ZIP 格式错误",
        "密码不正确",
        "archive-unlock-dialog",
    ] {
        assert!(
            !html.contains(raw),
            "multi-disk page must hide {raw}: {html}"
        );
    }

    let (status, _, html) = get_doc(&router, "/encrypted-corrupt.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("<h1>压缩包已损坏或不完整</h1>"), "{html}");
    assert!(!html.contains("ZIP 格式错误"), "{html}");
    assert!(!html.contains("密码不正确"), "{html}");
    assert!(!html.contains("AES ZIP 秘密"), "{html}");

    let (status, _, html) = get_doc(&router, "/evil.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("<h1>压缩包内路径不安全</h1>"), "{html}");
    assert!(html.contains("压缩包包含越界路径"), "{html}");
    let (status, _, html) = get_doc(&router, "/duplicate.tar/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("压缩包包含重复路径"), "{html}");
    let (status, _, html) = get_doc(&router, "/unsupported-version.7z/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("暂不支持这种压缩格式"), "{html}");
    assert!(!html.contains("UnsupportedVersion"), "{html}");
    let (status, _, html) = get_doc(&router, "/unsupported-method.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("无法预览压缩包"), "{html}");
    assert!(!html.contains("compression method"), "{html}");

    // Budget errors are 413 and keep the concrete configured size + actions.
    let (status, _, html) = get_doc(&router, "/nested-budget.zip/big.tar/").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let (h1, body, advice, title) = error_fields(&html);
    assert_eq!(title, "压缩包超出资源限制");
    assert_eq!(h1, "压缩包超出资源限制");
    assert_eq!(body, "压缩包单个条目超过 100 MB 上限");
    assert!(advice.contains("资源限制"), "{advice}");
    assert!(html.contains("data-history-back"), "{html}");
    assert!(html.contains("返回首页"), "{html}");

    // JSON unlock errors: structured copy for the modal island, never raw text.
    let json_cases = [
        (
            "encrypted-multidisk.zip/",
            StatusCode::BAD_REQUEST,
            "暂不支持分卷压缩包",
            "multi-disk",
        ),
        (
            "encrypted-corrupt.zip/",
            StatusCode::BAD_REQUEST,
            "压缩包已损坏或不完整",
            "EOCD",
        ),
        (
            "high-dict.tar.xz/",
            StatusCode::BAD_REQUEST,
            "压缩包超出资源限制",
            "mem_limit",
        ),
        (
            "unsupported-version.7z/",
            StatusCode::BAD_REQUEST,
            "暂不支持这种压缩格式",
            "UnsupportedVersion",
        ),
        (
            "garbage.7z/",
            StatusCode::BAD_REQUEST,
            "无法预览压缩包",
            "BadSignature",
        ),
        (
            "nested-budget.zip/big.tar/",
            StatusCode::PAYLOAD_TOO_LARGE,
            "压缩包超出资源限制",
            "big.tar",
        ),
    ];
    for (target, expected_status, expected_title, raw) in json_cases {
        let (status, headers, body) = post_form(
            &router,
            "/_archive?__mirador=archive",
            &form_body(target, "candidate-pass"),
            true,
        )
        .await;
        assert_eq!(status, expected_status, "{target}: {body}");
        assert!(
            header(&headers, "content-type").starts_with("application/json"),
            "{target}"
        );
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(value["status"], "error", "{target}: {body}");
        assert_eq!(value["title"], expected_title, "{target}: {body}");
        assert!(
            !body.contains(raw),
            "{target} leaks raw decoder text: {body}"
        );
        assert!(
            value["message"].as_str().is_some_and(|m| !m.is_empty()),
            "{body}"
        );
        assert!(
            value["advice"].as_str().is_some_and(|m| !m.is_empty()),
            "{body}"
        );
    }
}

/// Real deterministic text payload (numbered lines + end marker) for the real
/// large 7z budget/read case; no fake headers or blank padding.
fn real_text_payload(label: &str, lines: usize) -> Vec<u8> {
    let mut state = 0x9E37_79B9u32;
    let mut text = String::with_capacity(lines * 32);
    for index in 0..lines {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        text.push_str(&format!(
            "{label}-{index:05} {:08x}{:08x}\n",
            state,
            state.rotate_left(7)
        ));
    }
    text.push_str(&format!("END {label}\n"));
    text.into_bytes()
}

/// Build a real 7z archive from real payloads with the existing sevenz_rust2
/// dependency (no new crate, no system 7z). COPY keeps ~1.5 MiB entries fast
/// to encode in a debug test and keeps the real container above the budgets.
fn write_real_7z(path: &Path, entries: &[(&str, &[u8])]) {
    let mut writer = sevenz_rust2::ArchiveWriter::create(path).unwrap();
    writer.set_encrypt_header(false);
    writer.set_content_methods(vec![sevenz_rust2::EncoderConfiguration::new(
        sevenz_rust2::EncoderMethod::COPY,
    )]);
    for (name, data) in entries {
        writer
            .push_archive_entry(
                sevenz_rust2::ArchiveEntry::new_file(name),
                Some(std::io::Cursor::new(*data)),
            )
            .unwrap();
    }
    writer.finish().unwrap();
}

#[tokio::test]
async fn real_large_7z_entries_hit_real_budgets_and_read_back() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("real-large.7z");
    let first = real_text_payload("seven-a", 50_000);
    let second = real_text_payload("seven-b", 50_000);
    write_real_7z(&path, &[("seven-a.txt", &first), ("seven-b.txt", &second)]);
    let request = archive_request(&path);
    assert!(
        request.size > 3_000_000,
        "the real 7z container must hold both ~1.5 MiB payloads: {}",
        request.size
    );

    // Real 7z container budget, lowered near the real ~3.1 MB container:
    // TooLarge with the concrete size, 413 on the page (same as ZIP/tar).
    let container_limits = ArchiveLimits {
        max_bytes: 2 * 1024 * 1024,
        ..Default::default()
    };
    let error = ArchiveStore::with_limits(container_limits)
        .get(&request)
        .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{error}");
    assert!(error.is_too_large(), "{error}");
    assert_eq!(error.message, "压缩包超过 2 MB 上限", "{error}");
    let router = app(state_with_limits(dir.path(), container_limits));
    let (status, _, html) = get_doc(&router, "/real-large.7z/").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{html}");
    assert!(html.contains("<h1>压缩包超出资源限制</h1>"), "{html}");
    assert!(html.contains("压缩包超过 2 MB 上限"), "{html}");

    // Real 7z single-entry (~1.55 MB), extracted-total (~3.1 MB) and entry-count
    // (2 real entries) budgets: TooLarge with the clean concrete message (no
    // `7z 解压失败: Other(...)` wrapper), 413 HTML and 413 JSON on the real app
    // router; `EntryLimitExceeded`/`TotalSizeLimitExceeded` map to TooLarge.
    for (label, limits, expected) in [
        (
            "7z single entry 1M",
            ArchiveLimits {
                max_entry_bytes: 1024 * 1024,
                ..Default::default()
            },
            "压缩包单个条目超过 1 MB 上限",
        ),
        (
            "7z extracted total 2M",
            ArchiveLimits {
                max_extracted_bytes: 2 * 1024 * 1024,
                ..Default::default()
            },
            "压缩包解压后超过 2 MB 上限",
        ),
        (
            "7z entry count 1",
            ArchiveLimits {
                max_entries: 1,
                ..Default::default()
            },
            "压缩包条目超过 1 个",
        ),
    ] {
        let error = ArchiveStore::with_limits(limits).get(&request).unwrap_err();
        assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{label}: {error}");
        assert!(error.is_too_large(), "{label}: {error}");
        assert_eq!(error.message, expected, "{label}: {error}");
        assert!(!error.message.contains("7z 解压失败"), "{label}: {error}");

        let router = app(state_with_limits(dir.path(), limits));
        let (status, _, html) = get_doc(&router, "/real-large.7z/").await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{label}: {html}");
        assert!(
            html.contains("<h1>压缩包超出资源限制</h1>"),
            "{label}: {html}"
        );
        assert!(html.contains(expected), "{label}: {html}");
        assert!(
            !html.contains("7z 解压失败"),
            "{label} leaks wrapper: {html}"
        );
        assert!(
            !html.contains("Other(&quot;"),
            "{label} leaks wrapper: {html}"
        );

        let (json_status, headers, body) = post_form(
            &router,
            "/_archive?__mirador=archive",
            &form_body("real-large.7z/", "candidate-pass"),
            true,
        )
        .await;
        assert_eq!(
            json_status,
            StatusCode::PAYLOAD_TOO_LARGE,
            "{label}: {body}"
        );
        assert!(
            header(&headers, "content-type").starts_with("application/json"),
            "{label}"
        );
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(value["status"], "error", "{label}: {body}");
        assert_eq!(value["title"], "压缩包超出资源限制", "{label}: {body}");
        assert_eq!(value["message"], expected, "{label}: {body}");
        assert!(!body.contains("7z 解压失败"), "{label}: {body}");
    }

    // Default budgets extract both real entries; the cached files keep the
    // exact bytes and trailing end markers.
    let store = ArchiveStore::new();
    let extracted = store.get(&request).unwrap();
    assert_eq!(extracted.entries, 2);
    assert_eq!(extracted.bytes as usize, first.len() + second.len());
    for (name, data, marker) in [
        ("seven-a.txt", &first, "END seven-a\n"),
        ("seven-b.txt", &second, "END seven-b\n"),
    ] {
        let written = fs::read(extracted.root.join(name)).unwrap();
        assert_eq!(written.len(), data.len(), "{name}");
        assert_eq!(&written, data, "{name}");
        assert!(
            written.ends_with(marker.as_bytes()),
            "{name} keeps the real end marker"
        );
    }
}
