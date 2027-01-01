//! RUN-11: multi-root `--root` parsing, root names, ordered `[roots]`
//! persistence, strict settings loading and `instances` rendering.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use clap::CommandFactory;
use mirador::test_support::cli::RootCli;
use mirador::test_support::instance::{RuntimeRecord, cleanup_stale_runtime, run_dir};
use mirador::test_support::instances_cli::{OutputOptions, render_instances};
use mirador::test_support::roots::{
    CliRootError, DEFAULT_ROOT_NAME, MAX_ROOT_NAME_CHARS, RESERVED_ROOT_NAMES, RootEntry, RootMap,
    RootName, RootNameError, RootPathError, RootSet, RootSetError, RootValueKind, default_root_set,
    parse_root_value, resolve_root_path, roots_from_cli_values,
};
use mirador::test_support::settings::{
    EffectiveSettings, StoredSettings, apply_stored, effective_from_stored, explicit_flags,
    load_stored_checked, load_stored_from, resolve_run_roots, root_set_from_map, save_stored_to,
};

use super::support::{parse_cli, raw_args, run_options, touch, try_root_cli};
use crate::shared::RecordSpec;

fn make_dir(parent: &Path, name: &str) -> PathBuf {
    let dir = parent.join(name);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::canonicalize(&dir).unwrap()
}

fn root_names(set: &RootSet) -> Vec<String> {
    set.entries()
        .iter()
        .map(|entry| entry.name.as_str().to_string())
        .collect()
}

pub(super) fn entry(name: &str, path: impl Into<PathBuf>) -> RootEntry {
    RootEntry::new(RootName::parse(name).unwrap(), path.into())
}

/// Render a TOML string value the way the serializer does, so path assertions
/// stay correct on every platform (Windows backslashes are escaped).
fn toml_string(value: &str) -> String {
    toml::Value::String(value.to_string()).to_string()
}

fn run_help() -> String {
    let mut command = RootCli::command();
    command
        .find_subcommand_mut("run")
        .unwrap()
        .render_long_help()
        .to_string()
}

// --- `--root` value syntax: pure parsing -----------------------------------

#[test]
fn parse_root_value_treats_path_prefixes_and_windows_drives_as_paths() {
    for (raw, expected) in [
        ("/tmp/a:b", "/tmp/a:b"),
        ("./foo:bar", "./foo:bar"),
        ("../docs", "../docs"),
        ("~/docs", "~/docs"),
        ("~", "~"),
        ("\\docs", "\\docs"),
        ("\\\\server\\share", "\\\\server\\share"),
        ("C:\\docs", "C:\\docs"),
        ("D:/docs", "D:/docs"),
        ("c:\\", "c:\\"),
        // A single ASCII letter followed by `:/` or `:\` is always a drive
        // path, so `a:/abs` is a path and never root name `a`.
        ("a:/docs", "a:/docs"),
        ("a:\\docs", "a:\\docs"),
        ("/", "/"),
        ("./", "./"),
        ("foo/bar", "foo/bar"),
        ("dir/file:part", "dir/file:part"),
        ("foo\\bar", "foo\\bar"),
        ("  ./docs  ", "./docs"),
        ("  /tmp/a:b  ", "/tmp/a:b"),
        ("  C:\\docs  ", "C:\\docs"),
    ] {
        let parsed = parse_root_value(raw);
        assert_eq!(parsed.raw, raw, "{raw:?}");
        assert_eq!(
            parsed.kind,
            RootValueKind::Path(expected.to_string()),
            "{raw:?}"
        );
    }

    // A fullwidth colon is not the `name:path` separator.
    assert_eq!(
        parse_root_value("文档：./docs").kind,
        RootValueKind::Path("文档：./docs".to_string())
    );
}

#[test]
fn parse_root_value_splits_named_values_at_the_first_colon_before_a_separator() {
    for (raw, name, path) in [
        ("文档:./docs", "文档", "./docs"),
        ("docs:C:\\docs", "docs", "C:\\docs"),
        ("dir:./a:b", "dir", "./a:b"),
        ("foo:bar", "foo", "bar"),
        ("a:b:c", "a", "b:c"),
        ("a:b/c", "a", "b/c"),
        ("docs:\\tmp", "docs", "\\tmp"),
        ("  文档 : ./docs  ", "文档", "./docs"),
        ("foo : bar", "foo", "bar"),
        ("  docs:  ./x  ", "docs", "./x"),
    ] {
        let parsed = parse_root_value(raw);
        assert_eq!(parsed.raw, raw, "{raw:?}");
        assert_eq!(
            parsed.kind,
            RootValueKind::Named {
                name: name.to_string(),
                path: path.to_string(),
            },
            "{raw:?}"
        );
    }
}

#[test]
fn parse_root_value_marks_empty_name_or_path_as_invalid_named() {
    for raw in [
        ":path", "docs:", ":", "::", " :path ", " docs: ", "C:", "C:  ", ":/",
    ] {
        let parsed = parse_root_value(raw);
        assert_eq!(parsed.raw, raw, "{raw:?}");
        assert_eq!(parsed.kind, RootValueKind::InvalidNamed, "{raw:?}");
    }

    // An empty or whitespace-only value is a path, not a malformed name.
    for raw in ["", "   "] {
        let parsed = parse_root_value(raw);
        assert_eq!(parsed.raw, raw);
        assert_eq!(parsed.kind, RootValueKind::Path(String::new()), "{raw:?}");
    }
}

// --- Root name rules --------------------------------------------------------

#[test]
fn root_name_accepts_allowed_characters_and_trims_surrounding_whitespace() {
    for (raw, expected) in [
        ("docs", "docs"),
        ("  docs  ", "docs"),
        ("\tdocs\n", "docs"),
        ("文档", "文档"),
        ("my docs", "my docs"),
        ("a-b_c.d", "a-b_c.d"),
        ("123", "123"),
        (".hidden", ".hidden"),
        ("a..b", "a..b"),
        ("...", "..."),
        ("default", "default"),
        ("Default", "Default"),
        ("_navx", "_navx"),
        ("NAV", "NAV"),
        ("根 名-2.1_beta", "根 名-2.1_beta"),
    ] {
        let name = RootName::parse(raw).unwrap_or_else(|error| panic!("{raw:?}: {error:?}"));
        assert_eq!(name.as_str(), expected, "{raw:?}");
        assert_eq!(name.to_string(), expected, "{raw:?}");
    }
    assert_eq!(RootName::default_name().as_str(), DEFAULT_ROOT_NAME);
    assert_eq!(DEFAULT_ROOT_NAME, "default");
    assert_eq!(MAX_ROOT_NAME_CHARS, 24);

    for name in [
        "a".repeat(MAX_ROOT_NAME_CHARS),
        "根".repeat(MAX_ROOT_NAME_CHARS),
        format!("{}根", "a".repeat(MAX_ROOT_NAME_CHARS - 1)),
    ] {
        assert_eq!(RootName::parse(&name).unwrap().as_str(), name);
    }
    // Names are case-sensitive and never normalized.
    assert_ne!(
        RootName::parse("Docs").unwrap(),
        RootName::parse("docs").unwrap()
    );
}

#[test]
fn root_name_rejects_each_invalid_category_with_the_shared_wording() {
    let check = |raw: &str, expected: RootNameError, message: &str| {
        let error = RootName::parse(raw).expect_err(raw);
        assert_eq!(error, expected, "{raw:?}");
        assert_eq!(error.message(raw), message, "{raw:?}");
    };

    for raw in ["", "   ", "\t\n", "  \u{00a0}  "] {
        check(raw, RootNameError::Empty, "根名不能为空。");
    }
    for raw in [".", "..", " . ", " .. "] {
        check(raw, RootNameError::DotSegment, "根名不能是 . 或 ..。");
    }

    let too_long = [
        "a".repeat(MAX_ROOT_NAME_CHARS + 1),
        "根".repeat(MAX_ROOT_NAME_CHARS + 1),
        format!("{}根", "a".repeat(MAX_ROOT_NAME_CHARS)),
        format!("{}/", "a".repeat(MAX_ROOT_NAME_CHARS)),
        format!("{}📁", "a".repeat(MAX_ROOT_NAME_CHARS)),
    ];
    for raw in &too_long {
        check(raw, RootNameError::TooLong, "根名不能超过 24 个字符。");
    }

    for raw in ["a/b", "a\\b", "a:b", "a\tb", "a\nb", "a\u{0}b", "a\u{7f}b"] {
        check(
            raw,
            RootNameError::ForbiddenChar,
            "根名不能包含 /、\\、: 或控制字符。",
        );
    }

    for raw in [
        "📁",
        "a📁",
        "a+b",
        "a@b",
        "a,b",
        "a!b",
        "a（b）",
        "a\u{00a0}b",
        "a—b",
    ] {
        check(
            raw,
            RootNameError::UnsupportedChar,
            "根名只能包含中文、字母、数字、空格与 - _ .。",
        );
    }

    assert_eq!(
        RESERVED_ROOT_NAMES,
        ["_assets", "_format", "_nav", "_archive", "_search"]
    );
    for reserved in RESERVED_ROOT_NAMES {
        let expected = format!("根名「{reserved}」是保留名称，请换一个名称。");
        check(reserved, RootNameError::Reserved, &expected);
        let spaced = format!(" {reserved} ");
        check(&spaced, RootNameError::Reserved, &expected);
    }
}

#[test]
fn root_name_serde_reuses_the_same_validation_and_message() {
    let name = RootName::parse("文档").unwrap();
    assert_eq!(serde_json::to_string(&name).unwrap(), "\"文档\"");
    let parsed: RootName = serde_json::from_str("\"  文档  \"").unwrap();
    assert_eq!(parsed, name);

    let error = serde_json::from_str::<RootName>("\"_nav\"")
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("根名「_nav」是保留名称，请换一个名称。"),
        "{error}"
    );
    let error = serde_json::from_str::<RootName>("\"a/b\"")
        .unwrap_err()
        .to_string();
    assert!(
        error.contains("根名不能包含 /、\\、: 或控制字符。"),
        "{error}"
    );
}

// --- RootSet / RootMap ------------------------------------------------------

#[test]
fn root_set_keeps_order_and_applies_display_name_rules() {
    let single = RootSet::single_default(PathBuf::from("/projects/notes"));
    assert!(single.is_single());
    assert_eq!(single.len(), 1);
    assert_eq!(single.first().unwrap().name.as_str(), "default");
    assert_eq!(single.display_name(single.first().unwrap()), "notes");
    assert_eq!(single.display_names(), vec!["notes"]);
    assert_eq!(single.first_display_name(), "notes");
    assert_eq!(single.primary_path(), Some(Path::new("/projects/notes")));
    assert_eq!(
        single.get("default").unwrap().path,
        PathBuf::from("/projects/notes")
    );

    // An explicitly named `default` single root follows the same basename rule.
    let explicit_default =
        RootSet::from_single(RootName::default_name(), PathBuf::from("/srv/docs"));
    assert_eq!(explicit_default.first_display_name(), "docs");
    // Every other single root shows its root name.
    let named = RootSet::from_single(RootName::parse("文档").unwrap(), PathBuf::from("/srv/docs"));
    assert_eq!(named.first_display_name(), "文档");
    assert_eq!(named.display_names(), vec!["文档"]);

    // Multiple roots always show their root names, even `default`.
    let multi = RootSet::from_entries(vec![
        entry("default", "/srv/notes"),
        entry("设计", "/srv/design"),
        entry("文档", "/srv/docs"),
    ])
    .unwrap();
    assert!(!multi.is_single());
    assert_eq!(multi.len(), 3);
    assert_eq!(root_names(&multi), vec!["default", "设计", "文档"]);
    assert_eq!(multi.display_names(), vec!["default", "设计", "文档"]);
    assert_eq!(multi.first_display_name(), "default");
    let displays: Vec<String> = multi.iter().map(|item| multi.display_name(item)).collect();
    assert_eq!(displays, vec!["default", "设计", "文档"]);
    assert_eq!(
        multi.get("设计").unwrap().path,
        PathBuf::from("/srv/design")
    );
    assert!(multi.get("不存在").is_none());
    assert_eq!(
        multi.to_map().entries(),
        &[
            ("default".to_string(), "/srv/notes".to_string()),
            ("设计".to_string(), "/srv/design".to_string()),
            ("文档".to_string(), "/srv/docs".to_string()),
        ]
    );

    // A filesystem root has no basename; the display name stays non-empty.
    let filesystem_root = RootSet::single_default(PathBuf::from("/"));
    assert!(!filesystem_root.first_display_name().is_empty());

    assert_eq!(
        RootSet::from_entries(Vec::new()).unwrap_err(),
        RootSetError::Empty
    );
    let duplicate = RootSet::from_entries(vec![entry("文档", "/srv/a"), entry(" 文档 ", "/srv/b")])
        .unwrap_err();
    assert_eq!(
        duplicate,
        RootSetError::Duplicate {
            index: 1,
            name: "文档".to_string(),
        }
    );
    assert_eq!(duplicate.to_string(), "根名「文档」重复，请换一个名称。");
}

#[test]
fn root_map_to_root_set_validates_names_duplicates_and_paths_in_order() {
    let dir = tempfile::tempdir().unwrap();
    let docs = make_dir(dir.path(), "docs");
    let design = make_dir(dir.path(), "design");
    let docs_str = docs.to_string_lossy().to_string();
    let design_str = design.to_string_lossy().to_string();

    let map = RootMap::new(vec![
        ("设计".to_string(), design_str.clone()),
        ("文档".to_string(), docs_str.clone()),
    ]);
    assert_eq!(map.len(), 2);
    assert!(!map.is_empty());
    assert!(RootMap::default().is_empty());
    let roots = map.to_root_set().unwrap();
    assert_eq!(root_names(&roots), vec!["设计", "文档"]);
    assert_eq!(roots.entries()[0].path, design);
    assert_eq!(roots.entries()[1].path, docs);

    // The same canonical directory may be mounted under two names.
    let same = RootMap::new(vec![
        ("文档".to_string(), docs_str.clone()),
        ("别名".to_string(), docs_str.clone()),
    ])
    .to_root_set()
    .unwrap();
    assert_eq!(root_names(&same), vec!["文档", "别名"]);
    assert_eq!(same.entries()[0].path, same.entries()[1].path);

    let empty = RootMap::new(Vec::new()).to_root_set().unwrap_err();
    assert_eq!(empty, RootSetError::Empty);
    assert_eq!(empty.to_string(), "至少保留一个根目录。");

    let reserved = RootMap::single("_nav", docs_str.clone())
        .to_root_set()
        .unwrap_err();
    assert_eq!(
        reserved,
        RootSetError::Name {
            index: 0,
            error: RootNameError::Reserved,
            raw: "_nav".to_string(),
        }
    );
    assert_eq!(
        reserved.to_string(),
        "根名「_nav」是保留名称，请换一个名称。"
    );

    let duplicate = RootMap::new(vec![
        ("文档".to_string(), docs_str.clone()),
        (" 文档 ".to_string(), design_str.clone()),
    ])
    .to_root_set()
    .unwrap_err();
    assert_eq!(
        duplicate,
        RootSetError::Duplicate {
            index: 1,
            name: "文档".to_string(),
        }
    );
    assert_eq!(duplicate.to_string(), "根名「文档」重复，请换一个名称。");

    let missing = dir.path().join("missing");
    let missing_str = missing.to_string_lossy().to_string();
    let error = RootMap::new(vec![
        ("文档".to_string(), docs_str.clone()),
        ("设计".to_string(), missing_str.clone()),
    ])
    .to_root_set()
    .unwrap_err();
    assert_eq!(
        error,
        RootSetError::Path {
            index: 1,
            error: RootPathError::Unresolvable {
                raw: missing_str.clone(),
            },
        }
    );
    assert_eq!(error.to_string(), format!("无法解析根目录: {missing_str}"));

    let file = dir.path().join("file.txt");
    touch(&file, "# file\n");
    let file_canonical = std::fs::canonicalize(&file).unwrap();
    let file_raw = file.to_string_lossy().to_string();
    let error = RootMap::single("文档", file_raw).to_root_set().unwrap_err();
    assert!(
        matches!(
            error,
            RootSetError::Path {
                index: 0,
                error: RootPathError::NotDirectory { .. }
            }
        ),
        "{error:?}"
    );
    assert_eq!(
        error.to_string(),
        format!("根目录不是目录: {}", file_canonical.display())
    );
}

#[test]
fn resolve_root_path_canonicalizes_symlinks_and_reports_empty_and_missing() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    std::fs::create_dir_all(&docs_raw).unwrap();
    let docs = std::fs::canonicalize(&docs_raw).unwrap();

    assert_eq!(
        resolve_root_path(&docs_raw.to_string_lossy()).unwrap(),
        docs
    );
    #[cfg(unix)]
    {
        let link = dir.path().join("docs-link");
        std::os::unix::fs::symlink(&docs, &link).unwrap();
        assert_eq!(resolve_root_path(&link.to_string_lossy()).unwrap(), docs);
    }

    assert_eq!(
        resolve_root_path("").unwrap_err(),
        RootPathError::Empty { raw: String::new() }
    );
    assert_eq!(
        resolve_root_path("").unwrap_err().cli_message(),
        "无法解析根目录: "
    );
    assert_eq!(
        resolve_root_path("   ").unwrap_err().cli_message(),
        format!("无法解析根目录: {}", "   ")
    );
    let missing = dir.path().join("missing");
    let missing_str = missing.to_string_lossy().to_string();
    assert_eq!(
        resolve_root_path(&missing_str).unwrap_err(),
        RootPathError::Unresolvable {
            raw: missing_str.clone(),
        }
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let locked = dir.path().join("locked");
        std::fs::create_dir(&locked).unwrap();
        let canonical_locked = std::fs::canonicalize(&locked).unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        let uid = unsafe { libc::geteuid() };
        if uid != 0 {
            let error = resolve_root_path(&locked.to_string_lossy()).unwrap_err();
            assert!(
                matches!(error, RootPathError::Unreadable { .. }),
                "{error:?}"
            );
            assert_eq!(
                error.cli_message(),
                format!("根目录无法读取（权限不足）: {}", canonical_locked.display())
            );
        }
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

// --- CLI `--root` resolution ------------------------------------------------

#[test]
fn roots_from_cli_values_resolves_single_named_multi_and_canonicalizes_paths() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    let design_raw = dir.path().join("design");
    std::fs::create_dir_all(&docs_raw).unwrap();
    std::fs::create_dir_all(&design_raw).unwrap();
    let docs = std::fs::canonicalize(&docs_raw).unwrap();
    let design = std::fs::canonicalize(&design_raw).unwrap();
    let docs_str = docs_raw.to_string_lossy().to_string();
    let design_str = design_raw.to_string_lossy().to_string();

    let single = roots_from_cli_values(std::slice::from_ref(&docs_str)).unwrap();
    assert_eq!(root_names(&single), vec!["default"]);
    assert_eq!(single.entries()[0].path, docs);

    let named = roots_from_cli_values(&[format!("文档:{docs_str}")]).unwrap();
    assert_eq!(root_names(&named), vec!["文档"]);
    assert_eq!(named.entries()[0].path, docs);
    assert_eq!(named.first_display_name(), "文档");

    let explicit_default = roots_from_cli_values(&[format!("default:{docs_str}")]).unwrap();
    assert_eq!(root_names(&explicit_default), vec!["default"]);
    assert_eq!(explicit_default.entries()[0].path, docs);
    assert_eq!(explicit_default.first_display_name(), "docs");

    let spaced = roots_from_cli_values(&[format!("  文档 :  {docs_str}  ")]).unwrap();
    assert_eq!(root_names(&spaced), vec!["文档"]);
    assert_eq!(spaced.entries()[0].path, docs);

    let multi =
        roots_from_cli_values(&[format!("设计:{design_str}"), format!("文档:{docs_str}")]).unwrap();
    assert_eq!(root_names(&multi), vec!["设计", "文档"]);
    assert_eq!(multi.entries()[0].path, design);
    assert_eq!(multi.entries()[1].path, docs);

    let same =
        roots_from_cli_values(&[format!("文档:{docs_str}"), format!("别名:{docs_str}")]).unwrap();
    assert_eq!(root_names(&same), vec!["文档", "别名"]);
    assert_eq!(same.entries()[0].path, same.entries()[1].path);

    let name24 = "根".repeat(MAX_ROOT_NAME_CHARS);
    let boundary =
        roots_from_cli_values(&[format!("{name24}:{docs_str}"), format!("设计:{design_str}")])
            .unwrap();
    assert_eq!(root_names(&boundary), vec![name24, "设计".to_string()]);
}

#[test]
fn roots_from_cli_values_rejects_multi_bare_paths_and_malformed_named_values() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    let design_raw = dir.path().join("design");
    std::fs::create_dir_all(&docs_raw).unwrap();
    std::fs::create_dir_all(&design_raw).unwrap();
    let docs = docs_raw.to_string_lossy().to_string();
    let design = design_raw.to_string_lossy().to_string();

    let cases: Vec<(Vec<String>, String)> = vec![
        (vec![docs.clone(), design.clone()], docs.clone()),
        (vec![format!("文档:{docs}"), design.clone()], design.clone()),
        (vec![docs.clone(), format!("设计:{design}")], docs.clone()),
        (
            vec!["./docs".to_string(), "./design".to_string()],
            "./docs".to_string(),
        ),
        (
            vec!["./foo:bar".to_string(), "./design".to_string()],
            "./foo:bar".to_string(),
        ),
        (
            vec!["/tmp/a".to_string(), "/tmp/b".to_string()],
            "/tmp/a".to_string(),
        ),
    ];
    for (values, expected_raw) in &cases {
        let error = roots_from_cli_values(values).unwrap_err();
        assert_eq!(
            error,
            CliRootError::MultiBarePath {
                raw: expected_raw.clone(),
            },
            "{values:?}"
        );
        assert_eq!(
            error.message(),
            format!("--root 多根时每项都需要 name:path 格式：{expected_raw}"),
            "{values:?}"
        );
    }

    for (raw, expected) in [
        (":path", "--root 需要 name:path 格式：:path"),
        ("docs:", "--root 需要 name:path 格式：docs:"),
        ("  :path  ", "--root 需要 name:path 格式：  :path  "),
    ] {
        let error = roots_from_cli_values(&[raw.to_string()]).unwrap_err();
        assert_eq!(
            error,
            CliRootError::NamedFormat {
                raw: raw.to_string(),
            },
            "{raw:?}"
        );
        assert_eq!(error.message(), expected, "{raw:?}");
    }

    // Empty `--root` values are paths that cannot be resolved, not named-format errors.
    for raw in ["", "   "] {
        let error = roots_from_cli_values(&[raw.to_string()]).unwrap_err();
        assert_eq!(error.message(), "无法解析根目录: ", "{raw:?}");
    }

    let empty = roots_from_cli_values(&[]).unwrap_err();
    assert_eq!(empty, CliRootError::Set(RootSetError::Empty));
    assert_eq!(empty.message(), "至少保留一个根目录。");
}

#[test]
fn roots_from_cli_values_validates_names_with_the_shared_root_name_rules() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    std::fs::create_dir_all(&docs_raw).unwrap();
    let docs = docs_raw.to_string_lossy().to_string();

    for reserved in RESERVED_ROOT_NAMES {
        let error = roots_from_cli_values(&[format!("{reserved}:{docs}")]).unwrap_err();
        assert_eq!(
            error.message(),
            format!("根名「{reserved}」是保留名称，请换一个名称。"),
            "{reserved}"
        );
        assert!(
            matches!(
                error,
                CliRootError::Name {
                    error: RootNameError::Reserved,
                    ..
                }
            ),
            "{reserved}: {error:?}"
        );
    }

    let too_long = "根".repeat(MAX_ROOT_NAME_CHARS + 1);
    let error = roots_from_cli_values(&[format!("{too_long}:{docs}")]).unwrap_err();
    assert_eq!(
        error,
        CliRootError::Name {
            error: RootNameError::TooLong,
            raw: too_long.clone(),
        }
    );
    assert_eq!(error.message(), "根名不能超过 24 个字符。");

    for (name, expected) in [
        ("📁", "根名只能包含中文、字母、数字、空格与 - _ .。"),
        ("a+b", "根名只能包含中文、字母、数字、空格与 - _ .。"),
        ("a\tb", "根名不能包含 /、\\、: 或控制字符。"),
        (".", "根名不能是 . 或 ..。"),
        ("..", "根名不能是 . 或 ..。"),
    ] {
        let error = roots_from_cli_values(&[format!("{name}:{docs}")]).unwrap_err();
        assert_eq!(error.message(), expected, "{name:?}");
    }

    let duplicate =
        roots_from_cli_values(&[format!("文档:{docs}"), format!(" 文档 :{docs}")]).unwrap_err();
    assert_eq!(
        duplicate,
        CliRootError::Duplicate {
            name: "文档".to_string(),
        }
    );
    assert_eq!(duplicate.message(), "根名「文档」重复，请换一个名称。");
    let default_duplicate =
        roots_from_cli_values(&[format!("default:{docs}"), format!("default:{docs}")]).unwrap_err();
    assert_eq!(
        default_duplicate.message(),
        "根名「default」重复，请换一个名称。"
    );
    let ascii_duplicate =
        roots_from_cli_values(&[format!("ab:{docs}"), format!("ab:{docs}")]).unwrap_err();
    assert_eq!(ascii_duplicate.message(), "根名「ab」重复，请换一个名称。");
}

#[test]
fn roots_from_cli_values_reports_missing_file_and_unreadable_paths() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    std::fs::create_dir_all(&docs_raw).unwrap();
    let missing = dir.path().join("missing");
    let missing_str = missing.to_string_lossy().to_string();

    for values in [
        vec![missing_str.clone()],
        vec![format!("文档:{missing_str}")],
    ] {
        let error = roots_from_cli_values(&values).unwrap_err();
        assert_eq!(
            error,
            CliRootError::Path(RootPathError::Unresolvable {
                raw: missing_str.clone(),
            }),
            "{values:?}"
        );
        assert_eq!(
            error.message(),
            format!("无法解析根目录: {missing_str}"),
            "{values:?}"
        );
    }

    let file = dir.path().join("file.txt");
    touch(&file, "# file\n");
    let file_canonical = std::fs::canonicalize(&file).unwrap();
    let file_raw = file.to_string_lossy().to_string();
    let error = roots_from_cli_values(&[format!("文档:{file_raw}")]).unwrap_err();
    assert!(
        matches!(
            error,
            CliRootError::Path(RootPathError::NotDirectory { .. })
        ),
        "{error:?}"
    );
    assert_eq!(
        error.message(),
        format!("根目录不是目录: {}", file_canonical.display())
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let locked = dir.path().join("locked");
        std::fs::create_dir(&locked).unwrap();
        let canonical_locked = std::fs::canonicalize(&locked).unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        let uid = unsafe { libc::geteuid() };
        if uid != 0 {
            let locked_raw = locked.to_string_lossy().to_string();
            let error = roots_from_cli_values(&[format!("文档:{locked_raw}")]).unwrap_err();
            assert_eq!(
                error.message(),
                format!("根目录无法读取（权限不足）: {}", canonical_locked.display())
            );
        }
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

// --- CLI surface ------------------------------------------------------------

#[test]
fn cli_root_accepts_multi_value_and_repeated_forms_and_exposes_help() {
    assert!(parse_cli(&[]).root.is_empty());

    assert_eq!(
        run_options(&["run", "unit", "--root", "a", "b"]).root,
        vec!["a".to_string(), "b".to_string()]
    );
    assert_eq!(
        run_options(&["run", "unit", "--root", "a", "--root", "b"]).root,
        vec!["a".to_string(), "b".to_string()]
    );
    assert_eq!(
        run_options(&["run", "unit", "--root", "a", "b", "--root", "c"]).root,
        vec!["a".to_string(), "b".to_string(), "c".to_string()]
    );
    assert_eq!(
        run_options(&["run", "unit", "--root=only"]).root,
        vec!["only".to_string()]
    );

    // Options after a multi-value `--root` still parse.
    let options = run_options(&[
        "run",
        "unit",
        "--root",
        "a",
        "b",
        "--port",
        "9100",
        "--host",
        "127.0.0.1",
    ]);
    assert_eq!(options.root, vec!["a".to_string(), "b".to_string()]);
    assert_eq!(options.port, 9100);
    assert_eq!(options.host, "127.0.0.1");

    // At least one value is required, and `--mount` never existed.
    assert!(try_root_cli(&["run", "unit", "--root"]).is_err());
    assert!(try_root_cli(&["run", "unit", "--mount", "m:/tmp"]).is_err());

    let help = run_help();
    assert!(!help.contains("--mount"), "{help}");
    assert!(help.contains("--root <ROOT>..."), "{help}");
    for note in [
        "服务根目录；可写多个。",
        "单根可用路径（保存为根名 default）或 name:path",
        "多根每项用 name:path",
        "相对路径含冒号时写成 ./foo:bar",
        "默认当前目录",
        "无认证，所有根目录可读",
    ] {
        assert!(help.contains(note), "run help missing {note}: {help}");
    }
    assert!(!help.contains("整个 root 可读"), "{help}");

    let flags = explicit_flags(&raw_args(&["run", "unit", "--root", "a", "b"]));
    assert!(flags.contains("root"));
    assert!(!flags.contains("b"));
    assert!(explicit_flags(&raw_args(&["run", "unit", "--root=a"])).contains("root"));
    assert!(explicit_flags(&raw_args(&["run", "unit"])).is_empty());
}

#[test]
fn cli_resolve_roots_handles_multi_values_and_defaults_to_cwd() {
    let dir = tempfile::tempdir().unwrap();
    let docs_raw = dir.path().join("docs");
    let design_raw = dir.path().join("design");
    std::fs::create_dir_all(&docs_raw).unwrap();
    std::fs::create_dir_all(&design_raw).unwrap();
    let docs = std::fs::canonicalize(&docs_raw).unwrap();
    let design = std::fs::canonicalize(&design_raw).unwrap();
    let docs_str = docs_raw.to_string_lossy().to_string();
    let design_str = design_raw.to_string_lossy().to_string();

    let multi = parse_cli(&[
        "--root",
        &format!("文档:{docs_str}"),
        "--root",
        &format!("设计:{design_str}"),
    ])
    .resolve_roots()
    .unwrap();
    assert_eq!(root_names(&multi), vec!["文档", "设计"]);
    assert_eq!(multi.entries()[0].path, docs);
    assert_eq!(multi.entries()[1].path, design);

    let cwd = std::fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
    let default = parse_cli(&[]).resolve_roots().unwrap();
    assert_eq!(root_names(&default), vec!["default"]);
    assert_eq!(default.entries()[0].path, cwd);
    assert_eq!(default_root_set().unwrap(), default);
}

// --- Persistence ------------------------------------------------------------

#[test]
fn stored_settings_serialize_roots_table_in_order_without_legacy_root() {
    let dir = tempfile::tempdir().unwrap();
    let docs = make_dir(dir.path(), "docs");
    let design = make_dir(dir.path(), "design");
    let roots = RootSet::from_entries(vec![
        entry("文档", docs.clone()),
        entry("设计", design.clone()),
    ])
    .unwrap();
    let mut effective = EffectiveSettings::from_cli_roots(&parse_cli(&["--port", "9000"]), roots);
    effective
        .plugins
        .insert("format-prettier".to_string(), false);
    let path = dir.path().join("instances/team/settings.toml");
    save_stored_to(&path, &effective.to_stored()).unwrap();

    let text = std::fs::read_to_string(&path).unwrap();
    let value: toml::Table = toml::from_str(&text).unwrap();
    assert!(value.contains_key("roots"), "{text}");
    assert!(!value.contains_key("root"), "{text}");
    assert!(text.contains("[roots]"), "{text}");
    assert!(text.contains("[plugins]"), "{text}");
    assert!(text.contains("format-prettier = false"), "{text}");
    // `[roots]` is written after every scalar and before other tables.
    let roots_table = text.find("[roots]").unwrap();
    let plugins_table = text.find("[plugins]").unwrap();
    assert!(text.find("max_preview").unwrap() < roots_table, "{text}");
    assert!(roots_table < plugins_table, "{text}");
    assert!(
        !text
            .lines()
            .any(|line| line.trim_start().starts_with("root =")),
        "{text}"
    );

    // Chinese keys are quoted TOML keys and keep declaration order.
    let docs_key = format!(
        "{} = {}",
        toml_string("文档"),
        toml_string(&docs.to_string_lossy())
    );
    let design_key = format!(
        "{} = {}",
        toml_string("设计"),
        toml_string(&design.to_string_lossy())
    );
    let docs_at = text
        .find(&docs_key)
        .unwrap_or_else(|| panic!("missing {docs_key} in {text}"));
    let design_at = text
        .find(&design_key)
        .unwrap_or_else(|| panic!("missing {design_key} in {text}"));
    assert!(docs_at < design_at, "{text}");

    let expected = vec![
        ("文档".to_string(), docs.to_string_lossy().to_string()),
        ("设计".to_string(), design.to_string_lossy().to_string()),
    ];
    let loaded = load_stored_checked(&path).unwrap();
    assert_eq!(
        loaded.roots.as_ref().unwrap().entries(),
        expected.as_slice()
    );
    assert_eq!(loaded.port, Some(9000));
    assert_eq!(loaded.plugins.get("format-prettier"), Some(&false));

    // `--from` copies settings.toml through a `toml::Table` roundtrip (the
    // managed-TLS rewrite path); `[roots]` order must survive it.
    let mut table: toml::Table = toml::from_str(&text).unwrap();
    table.insert(
        "tls_cert".to_string(),
        toml::Value::String("/from/cert.pem".to_string()),
    );
    let copied = toml::to_string(&table).unwrap();
    let copied_stored: StoredSettings = toml::from_str(&copied).unwrap();
    assert_eq!(
        copied_stored.roots.unwrap().entries(),
        expected.as_slice(),
        "toml::Table roundtrip must keep [roots] order"
    );
    assert_eq!(copied_stored.tls_cert.as_deref(), Some("/from/cert.pem"));
    assert_eq!(copied_stored.plugins.get("format-prettier"), Some(&false));
}

#[test]
fn stored_roots_deserialize_in_document_order_and_effective_overlay_keeps_them() {
    let stored: StoredSettings =
        toml::from_str("[roots]\n\"设计\" = \"/srv/design\"\n\"文档\" = \"/srv/docs\"\n").unwrap();
    let entries = stored.roots.as_ref().unwrap().entries().to_vec();
    assert_eq!(
        entries,
        vec![
            ("设计".to_string(), "/srv/design".to_string()),
            ("文档".to_string(), "/srv/docs".to_string()),
        ]
    );

    let defaults = EffectiveSettings::from_cli(&parse_cli(&[]), Path::new("/tmp/default"));
    let merged = effective_from_stored(&stored, &defaults);
    assert_eq!(root_names(&merged.roots), vec!["设计", "文档"]);
    assert_eq!(merged.roots.entries()[0].path, Path::new("/srv/design"));
    assert_eq!(merged.roots.entries()[1].path, Path::new("/srv/docs"));

    // Invalid stored roots never replace the effective snapshot's roots.
    let invalid: StoredSettings = toml::from_str("[roots]\n_nav = \"/srv/docs\"\n").unwrap();
    let merged = effective_from_stored(&invalid, &defaults);
    assert_eq!(root_names(&merged.roots), vec!["default"]);
    assert_eq!(merged.roots.entries()[0].path, Path::new("/tmp/default"));

    // The settings snapshot converts raw stored roots without touching disk.
    let raw = RootMap::new(vec![("文档".to_string(), "  /srv/docs  ".to_string())]);
    let set = root_set_from_map(&raw).unwrap();
    assert_eq!(set.entries()[0].path, Path::new("/srv/docs"));
    assert!(root_set_from_map(&RootMap::new(Vec::new())).is_none());
}

#[test]
fn resolve_run_roots_prefers_explicit_then_stored_then_cwd() {
    let dir = tempfile::tempdir().unwrap();
    let docs = make_dir(dir.path(), "docs");
    let design = make_dir(dir.path(), "design");
    let docs_str = docs.to_string_lossy().to_string();
    let design_str = design.to_string_lossy().to_string();

    let multi_stored = StoredSettings {
        roots: Some(RootMap::new(vec![
            ("设计".to_string(), design_str.clone()),
            ("文档".to_string(), docs_str.clone()),
        ])),
        host: Some("0.0.0.0".to_string()),
        ..Default::default()
    };
    let no_explicit = explicit_flags(&raw_args(&["run", "unit"]));
    assert!(no_explicit.is_empty());

    // Stored `[roots]` are used in order when no `--root` is passed, and
    // `apply_stored` never copies them into `--root`.
    let mut cli = parse_cli(&[]);
    apply_stored(&mut cli, &multi_stored, &no_explicit).unwrap();
    assert!(cli.root.is_empty());
    assert_eq!(cli.host, "0.0.0.0");
    let roots = resolve_run_roots(&cli, &multi_stored, &no_explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["设计", "文档"]);
    assert_eq!(roots.entries()[0].path, design);
    assert_eq!(roots.entries()[1].path, docs);

    // An explicit single `--root` replaces the whole stored set.
    let single_args = raw_args(&["run", "unit", "--root", &docs_str]);
    let explicit = explicit_flags(&single_args);
    let cli = parse_cli(&["--root", &docs_str]);
    let roots = resolve_run_roots(&cli, &multi_stored, &explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["default"]);
    assert_eq!(roots.entries()[0].path, docs);

    // Explicit multi `--root` replaces a stored single root, preserving order.
    let single_stored = StoredSettings {
        roots: Some(RootMap::single("文档", docs_str.clone())),
        ..Default::default()
    };
    let multi_args = raw_args(&[
        "run",
        "unit",
        "--root",
        &format!("设计:{design_str}"),
        "--root",
        &format!("文档:{docs_str}"),
    ]);
    let explicit = explicit_flags(&multi_args);
    let cli = parse_cli(&[
        "--root",
        &format!("设计:{design_str}"),
        "--root",
        &format!("文档:{docs_str}"),
    ]);
    let roots = resolve_run_roots(&cli, &single_stored, &explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["设计", "文档"]);
    assert_eq!(roots.entries()[0].path, design);
    assert_eq!(roots.entries()[1].path, docs);

    // No stored roots and no explicit root: current directory as `default`.
    let cwd = std::fs::canonicalize(std::env::current_dir().unwrap()).unwrap();
    let roots =
        resolve_run_roots(&parse_cli(&[]), &StoredSettings::default(), &no_explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["default"]);
    assert_eq!(roots.entries()[0].path, cwd);
}

#[test]
fn resolve_run_roots_handles_empty_and_invalid_stored_with_explicit_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let docs = make_dir(dir.path(), "docs");
    let docs_str = docs.to_string_lossy().to_string();
    let no_explicit = explicit_flags(&raw_args(&["run", "unit"]));
    let explicit = explicit_flags(&raw_args(&["run", "unit", "--root", &docs_str]));

    // An empty stored `[roots]` table fails when selected...
    let empty = StoredSettings {
        roots: Some(RootMap::new(Vec::new())),
        ..Default::default()
    };
    let error = resolve_run_roots(&parse_cli(&[]), &empty, &no_explicit).unwrap_err();
    assert_eq!(error.to_string(), "至少保留一个根目录。");
    // ...but an explicit `--root` replaces it and starts cleanly.
    let roots = resolve_run_roots(&parse_cli(&["--root", &docs_str]), &empty, &explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["default"]);
    assert_eq!(roots.entries()[0].path, docs);

    // A stored reserved name fails unless explicit roots replace the set.
    let reserved = StoredSettings {
        roots: Some(RootMap::single("_nav", docs_str.clone())),
        ..Default::default()
    };
    let error = resolve_run_roots(&parse_cli(&[]), &reserved, &no_explicit).unwrap_err();
    assert_eq!(error.to_string(), "根名「_nav」是保留名称，请换一个名称。");
    let roots =
        resolve_run_roots(&parse_cli(&["--root", &docs_str]), &reserved, &explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["default"]);

    // A stale stored directory fails unless explicit roots replace the set.
    let missing = dir.path().join("missing");
    let missing_str = missing.to_string_lossy().to_string();
    let stale = StoredSettings {
        roots: Some(RootMap::single("文档", missing_str.clone())),
        ..Default::default()
    };
    let error = resolve_run_roots(&parse_cli(&[]), &stale, &no_explicit).unwrap_err();
    assert_eq!(error.to_string(), format!("无法解析根目录: {missing_str}"));
    let roots = resolve_run_roots(&parse_cli(&["--root", &docs_str]), &stale, &explicit).unwrap();
    assert_eq!(root_names(&roots), vec!["default"]);
    assert_eq!(roots.entries()[0].path, docs);

    // With an explicit root, stored roots are never validated: an invalid
    // explicit value reports its own error, not the stored one.
    let bad_cli = parse_cli(&["--root", ":broken"]);
    let bad_explicit = explicit_flags(&raw_args(&["run", "unit", "--root", ":broken"]));
    let error = resolve_run_roots(&bad_cli, &stale, &bad_explicit).unwrap_err();
    assert_eq!(error.to_string(), "--root 需要 name:path 格式：:broken");

    // Explicit flags alone (without values) still count as explicit.
    let flags_only: HashSet<&'static str> = HashSet::from(["root"]);
    let error = resolve_run_roots(&parse_cli(&[]), &stale, &flags_only).unwrap_err();
    assert_eq!(error.to_string(), "至少保留一个根目录。");
}

// --- Strict settings loading -------------------------------------------------

#[test]
fn load_stored_checked_fails_hard_on_corrupt_legacy_and_invalid_roots() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");

    // Corrupt TOML: error names the path, asks for repair, never rewrites.
    let corrupt = "not = [valid\n";
    touch(&path, corrupt);
    let error = load_stored_checked(&path).unwrap_err().to_string();
    assert!(
        error.starts_with(&format!("运行单元配置无法解析：{}（", path.display())),
        "{error}"
    );
    assert!(error.ends_with("）。请修复该文件后重试。"), "{error}");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), corrupt);

    // Legacy top-level `root`: error asks for a manual [roots] conversion.
    let legacy = "host = \"127.0.0.1\"\nroot = \"/old/root\"\nport = 9000\n";
    touch(&path, legacy);
    let error = load_stored_checked(&path).unwrap_err().to_string();
    assert_eq!(
        error,
        format!(
            "运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{}",
            path.display()
        )
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), legacy);

    // `root` wins even when a `[roots]` table is also present.
    let both = "root = \"/old/root\"\n\n[roots]\ndefault = \"/new/root\"\n";
    touch(&path, both);
    let error = load_stored_checked(&path).unwrap_err().to_string();
    assert!(
        error.contains("运行单元配置仍是旧格式（root 字段）"),
        "{error}"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), both);

    // Every malformed `[roots]` shape shares one message and leaves the file alone.
    for text in [
        "roots = \"/srv/docs\"\n",
        "roots = [\"/srv/docs\"]\n",
        "[roots]\ndefault = 123\n",
        "[roots]\ndefault = true\n",
        "[roots]\ndefault = { path = \"/srv/docs\" }\n",
        "[roots.default]\npath = \"/srv/docs\"\n",
    ] {
        touch(&path, text);
        let error = load_stored_checked(&path).unwrap_err().to_string();
        assert_eq!(
            error, "根目录配置无效：[roots] 必须是名称到路径的映射。",
            "{text}"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    }

    // An empty `[roots]` table is retained raw; selecting it fails later.
    let empty = "host = \"127.0.0.1\"\n\n[roots]\n";
    touch(&path, empty);
    let stored = load_stored_checked(&path).unwrap();
    let map = stored.roots.as_ref().expect("empty [roots] is retained");
    assert!(map.is_empty());
    assert_eq!(
        map.to_root_set().unwrap_err().to_string(),
        "至少保留一个根目录。"
    );
    assert_eq!(stored.host.as_deref(), Some("127.0.0.1"));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), empty);

    // Non-UTF-8 bytes use the same parse-error wording and stay untouched.
    let invalid_bytes = [0xff_u8, 0xfe, 0x00];
    std::fs::write(&path, invalid_bytes).unwrap();
    let error = load_stored_checked(&path).unwrap_err().to_string();
    assert!(
        error.starts_with(&format!("运行单元配置无法解析：{}（", path.display())),
        "{error}"
    );
    assert!(error.ends_with("）。请修复该文件后重试。"), "{error}");
    assert_eq!(std::fs::read(&path).unwrap(), invalid_bytes);

    // An empty file and a missing file are empty profiles.
    touch(&path, "");
    let empty_file = load_stored_checked(&path).unwrap();
    assert!(empty_file.roots.is_none());
    assert_eq!(empty_file.port, None);
    let missing = dir.path().join("missing.toml");
    let default = load_stored_checked(&missing).unwrap();
    assert!(default.roots.is_none());
    assert_eq!(default.port, None);
    let unreadable = load_stored_checked(dir.path()).unwrap_err().to_string();
    assert!(
        unreadable.starts_with(&format!("无法读取运行单元配置：{}（", dir.path().display())),
        "{unreadable}"
    );
}

#[test]
fn load_stored_checked_warns_and_drops_invalid_non_root_fields() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.toml");
    let text = [
        "host = 123",
        "port = 9100",
        "max_preview = \"7K\"",
        "archive_max_depth = 9",
        "export_max_pages = \"many\"",
        "future_field = \"keep me\"",
        "safe = true",
        "html_port = 9001",
        "no_search = true",
        "[plugins]",
        "format-prettier = false",
        "broken-plugin = \"yes\"",
        "[roots]",
        "\"文档\" = \"/raw/docs\"",
        "\"设计\" = \"/raw/design\"",
    ]
    .join("\n");
    touch(&path, &text);

    let stored = load_stored_checked(&path).unwrap();
    assert_eq!(stored.port, Some(9100));
    assert_eq!(stored.max_preview.as_deref(), Some("7K"));
    assert_eq!(stored.archive_max_depth, Some(9));
    assert_eq!(stored.export_max_pages, None);
    assert_eq!(stored.host, None);
    assert_eq!(stored.plugins.len(), 1);
    assert_eq!(stored.plugins.get("format-prettier"), Some(&false));
    // Roots stay raw until selected, preserving order and names.
    assert_eq!(
        stored.roots.as_ref().unwrap().entries(),
        &[
            ("文档".to_string(), "/raw/docs".to_string()),
            ("设计".to_string(), "/raw/design".to_string()),
        ]
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), text);

    // Saving the loaded profile drops the invalid and unknown keys.
    save_stored_to(&path, &stored).unwrap();
    let rewritten = std::fs::read_to_string(&path).unwrap();
    let value: toml::Table = toml::from_str(&rewritten).unwrap();
    for dropped in ["host", "future_field", "safe", "html_port", "no_search"] {
        assert!(
            !value.contains_key(dropped),
            "dropped {dropped}: {rewritten}"
        );
    }
    assert!(rewritten.contains("port = 9100"), "{rewritten}");
    assert!(rewritten.contains("max_preview = \"7K\""), "{rewritten}");
    assert!(rewritten.contains("format-prettier = false"), "{rewritten}");
    assert!(!rewritten.contains("broken-plugin"), "{rewritten}");
    let reloaded = load_stored_checked(&path).unwrap();
    assert_eq!(reloaded.port, Some(9100));
    assert_eq!(
        reloaded.roots.unwrap().entries(),
        &[
            ("文档".to_string(), "/raw/docs".to_string()),
            ("设计".to_string(), "/raw/design".to_string()),
        ]
    );

    // The tolerant reader falls back to defaults for hard errors (settings page
    // reads) while the strict reader used at startup rejects them.
    touch(&path, "root = \"/old/root\"\n");
    assert!(load_stored_checked(&path).is_err());
    let tolerant = load_stored_from(&path);
    assert!(tolerant.roots.is_none());
    assert_eq!(tolerant.port, None);
    touch(&path, "not = [valid\n");
    assert!(load_stored_checked(&path).is_err());
    let tolerant = load_stored_from(&path);
    assert!(tolerant.roots.is_none());
}

// --- Runtime records ---------------------------------------------------------

pub(super) fn instance_record(unit: &str, roots: RootSet, settings_origin: &str) -> RuntimeRecord {
    let config_dir = PathBuf::from(format!("/tmp/config/instances/{unit}"));
    RecordSpec::new(
        "abcd2345",
        unit,
        &config_dir,
        Path::new("/tmp/run/locks/abcd2345.lock"),
        1,
    )
    .roots(roots)
    .settings_origin(settings_origin)
    .main_origin("http://127.0.0.1:8000", 8000)
    .build()
}

#[test]
fn runtime_record_roundtrips_ordered_roots_and_rejects_legacy_records() {
    let roots = RootSet::from_entries(vec![
        entry("文档", "/srv/docs"),
        entry("设计", "/srv/design"),
    ])
    .unwrap();
    let mut record = instance_record("team", roots.clone(), "");
    record.effective = Some(EffectiveSettings::from_cli_roots(
        &parse_cli(&["--port", "9000"]),
        roots.clone(),
    ));
    let text = toml::to_string_pretty(&record).unwrap();
    assert_eq!(text.matches("[[roots]]").count(), 2, "{text}");
    assert_eq!(text.matches("[[effective.roots]]").count(), 2, "{text}");
    assert!(
        !text
            .lines()
            .any(|line| line.trim_start().starts_with("root =")),
        "{text}"
    );
    let docs_at = text
        .find(&format!("name = {}", toml_string("文档")))
        .unwrap();
    let design_at = text
        .find(&format!("name = {}", toml_string("设计")))
        .unwrap();
    assert!(docs_at < design_at, "{text}");

    let back: RuntimeRecord = toml::from_str(&text).unwrap();
    assert_eq!(back.roots, roots);
    assert_eq!(root_names(&back.roots), vec!["文档", "设计"]);
    assert_eq!(back.roots.entries()[0].path, Path::new("/srv/docs"));
    let effective = back.effective.expect("effective snapshot must round-trip");
    assert_eq!(effective.roots, roots);
    assert_eq!(root_names(&effective.roots), vec!["文档", "设计"]);

    let single = instance_record(
        "solo",
        RootSet::single_default(PathBuf::from("/srv/docs")),
        "",
    );
    let single_text = toml::to_string_pretty(&single).unwrap();
    assert_eq!(single_text.matches("[[roots]]").count(), 1, "{single_text}");
    assert!(single_text.contains("name = \"default\""), "{single_text}");
    assert!(
        !single_text
            .lines()
            .any(|line| line.trim_start().starts_with("root =")),
        "{single_text}"
    );
    let single_back: RuntimeRecord = toml::from_str(&single_text).unwrap();
    assert_eq!(single_back.roots, single.roots);

    // Old `root`-only records no longer parse and are cleaned up as stale.
    let legacy = "code = \"legacy01\"\nprofile = \"old\"\npid = 1\nstarted_unix = 1\nversion = \"test\"\nroot = \"/old/root\"\nlock_path = \"/tmp/run/locks/legacy01.lock\"\nmain_origin = \"http://127.0.0.1:9000\"\nmain_port = 9000\nsettings_origin = \"\"\n";
    assert!(toml::from_str::<RuntimeRecord>(legacy).is_err());

    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(run_dir(dir.path())).unwrap();
    let legacy_path = run_dir(dir.path()).join("legacy01.toml");
    std::fs::write(&legacy_path, legacy).unwrap();
    cleanup_stale_runtime(dir.path());
    assert!(!legacy_path.exists(), "legacy record must be removed");
}

// --- `instances` rendering ---------------------------------------------------

#[test]
fn render_instances_json_and_tsv_cover_single_and_multi_roots() {
    let single_named = instance_record(
        "solo",
        RootSet::from_single(RootName::parse("文档").unwrap(), PathBuf::from("/srv/docs")),
        "http://127.0.0.1:8001",
    );
    let multi = instance_record(
        "team",
        RootSet::from_entries(vec![
            entry("设计", "/srv/design"),
            entry("文档", "/srv/docs"),
        ])
        .unwrap(),
        "",
    );
    let records = vec![single_named, multi];

    let json = render_instances(&records, OutputOptions::json());
    let value: serde_json::Value = serde_json::from_str(&json).unwrap();
    let rows = value.as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["unit"], "solo");
    assert_eq!(rows[0]["root"], "/srv/docs");
    assert_eq!(
        rows[0]["roots"],
        serde_json::json!([{"name": "文档", "path": "/srv/docs"}])
    );
    assert_eq!(rows[0]["settings_origin"], "http://127.0.0.1:8001");
    assert_eq!(rows[0]["settings_started"], true);
    assert_eq!(rows[1]["unit"], "team");
    assert_eq!(rows[1]["root"], serde_json::Value::Null);
    assert_eq!(
        rows[1]["roots"],
        serde_json::json!([
            {"name": "设计", "path": "/srv/design"},
            {"name": "文档", "path": "/srv/docs"},
        ])
    );
    assert_eq!(rows[1]["settings_origin"], "");
    assert_eq!(rows[1]["settings_started"], false);
    assert_eq!(
        rows[1]["settings_link_command"],
        "mirador settings-link team"
    );
    assert_eq!(rows[1]["config_dir"], "/tmp/config/instances/team");
    assert_eq!(rows[1]["main_origin"], "http://127.0.0.1:8000");

    let tsv = render_instances(&records, OutputOptions::plain());
    let lines: Vec<&str> = tsv.lines().collect();
    assert_eq!(lines[0], "运行单元\t根目录\t主地址\t设置页地址\t配置目录");
    assert_eq!(lines.len(), 3);
    for line in &lines {
        assert_eq!(
            line.split('\t').count(),
            5,
            "row must keep five cells: {line}"
        );
    }
    let rows: Vec<Vec<&str>> = lines[1..]
        .iter()
        .map(|line| line.split('\t').collect())
        .collect();
    assert_eq!(
        rows[0],
        vec![
            "solo",
            "/srv/docs",
            "http://127.0.0.1:8000",
            "http://127.0.0.1:8001",
            "/tmp/config/instances/solo",
        ]
    );
    assert_eq!(rows[1][0], "team");
    assert_eq!(rows[1][1], "2 个根：设计、文档");
    assert_eq!(rows[1][2], "http://127.0.0.1:8000");
    assert_eq!(rows[1][3], "未启动（mirador settings-link team）");
    assert_eq!(rows[1][4], "/tmp/config/instances/team");

    // Three roots list every name in configured order.
    let three = instance_record(
        "三根",
        RootSet::from_entries(vec![
            entry("文档", "/srv/docs"),
            entry("设计", "/srv/design"),
            entry("第三", "/srv/third"),
        ])
        .unwrap(),
        "",
    );
    let tsv = render_instances(std::slice::from_ref(&three), OutputOptions::plain());
    let row: Vec<&str> = tsv.lines().nth(1).unwrap().split('\t').collect();
    assert_eq!(row[1], "3 个根：文档、设计、第三");
    assert_eq!(row.len(), 5);
    let json = render_instances(&[three], OutputOptions::json());
    let value: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(value[0]["root"], serde_json::Value::Null);
    assert_eq!(value[0]["roots"].as_array().unwrap().len(), 3);
    assert_eq!(value[0]["roots"][2]["name"], "第三");

    // Empty instance lists stay unchanged.
    assert_eq!(
        render_instances(&[], OutputOptions::plain()),
        "没有正在运行的 mirador 实例\n"
    );
    assert_eq!(render_instances(&[], OutputOptions::json()), "[]\n");
}
