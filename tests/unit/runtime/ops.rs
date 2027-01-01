//! RUN-10: `mirador instances` rendering contract.

use std::path::Path;

use mirador::test_support::instance::RuntimeRecord;
use mirador::test_support::instances_cli::{
    OutputOptions, WidthSource, render_instances, resolve_terminal_width,
};
use mirador::test_support::roots::RootSet;

use crate::shared::{RecordSpec, TTY_HEADERS, display_width, parse_stacked, parse_table_cells};

const TSV_HEADER: &str = "运行单元\t根目录\t主地址\t设置页地址\t配置目录";

fn record(unit: &str, root: &str, config_dir: &str, settings_origin: &str) -> RuntimeRecord {
    RecordSpec::new(
        "wxyz6789",
        unit,
        Path::new(config_dir),
        Path::new("/tmp/run/locks/test.lock"),
        1,
    )
    .roots(RootSet::single_default(root.into()))
    .settings_origin(settings_origin)
    .main_origin("http://127.0.0.1:8000", 8000)
    .build()
}

fn short_record(unit: &str, settings_origin: &str) -> RuntimeRecord {
    record(
        unit,
        "/tmp/root",
        &format!("/tmp/config/{unit}"),
        settings_origin,
    )
}

mod run_10_instances_output {
    use super::*;

    #[test]
    fn wide_table_has_only_five_fields_in_user_order() {
        let row = short_record("team-alpha", "http://127.0.0.1:8001");
        let text = render_instances(&[row], OutputOptions::tty(160));
        let (cells, lines) = parse_table_cells(&text);
        assert_eq!(
            cells,
            [
                "team-alpha".to_string(),
                "http://127.0.0.1:8000".to_string(),
                "http://127.0.0.1:8001".to_string(),
                "/tmp/root".to_string(),
                "/tmp/config/team-alpha".to_string(),
            ]
        );
        assert_eq!(lines.len(), 1, "short row should fit on one line");
        assert!(text.starts_with("运行单元    主地址"));
        for forbidden in ["运行码", "类型", "提示", "下一步", "设置页未启动", "…"]
        {
            assert!(
                !text.contains(forbidden),
                "unexpected {forbidden} in {text}"
            );
        }
        assert!(text.lines().all(|line| display_width(line) <= 160));
    }

    #[test]
    fn long_values_wrap_instead_of_truncating() {
        let long_root = "/Users/someone/very/deep/workspace/with/a/long/project/root/directory";
        let long_dir =
            "/Users/someone/very/deep/workspace/config/instances/team-alpha-with-long-name";
        let row = record(
            "team-alpha-with-long-name",
            long_root,
            long_dir,
            "http://127.0.0.1:8001",
        );
        for width in [120usize, 80, 60, 46] {
            let text = render_instances(std::slice::from_ref(&row), OutputOptions::tty(width));
            let (cells, _) = parse_table_cells(&text);
            assert_eq!(
                cells,
                [
                    "team-alpha-with-long-name".to_string(),
                    "http://127.0.0.1:8000".to_string(),
                    "http://127.0.0.1:8001".to_string(),
                    long_root.to_string(),
                    long_dir.to_string(),
                ],
                "wrapped cells must reconstruct whole values at width {width}"
            );
            assert!(!text.contains('…'), "no truncation at width {width}");
            for line in text.lines() {
                assert!(
                    display_width(line) <= width,
                    "line exceeds width {width}: {line}"
                );
            }
        }
    }

    #[test]
    fn widths_60_and_46_keep_the_header_and_values() {
        let row = short_record("team-alpha", "");
        for width in [60usize, 46] {
            let text = render_instances(std::slice::from_ref(&row), OutputOptions::tty(width));
            let (cells, _) = parse_table_cells(&text);
            assert_eq!(cells[0], "team-alpha", "width {width}");
            assert_eq!(cells[2], "未启动", "width {width}");
            assert_eq!(cells[4], "/tmp/config/team-alpha", "width {width}");
            assert!(text.lines().next().unwrap().contains("设置页地址"));
            assert!(text.lines().all(|line| display_width(line) <= width));
        }
    }

    #[test]
    fn ultra_narrow_terminal_stacks_the_same_five_fields() {
        let long_root = "/Users/someone/very/deep/workspace/with/a/long/project/root";
        let row = record("team-alpha", long_root, "/tmp/config/team-alpha", "");
        for width in 40usize..=45 {
            let text = render_instances(std::slice::from_ref(&row), OutputOptions::tty(width));
            let values = parse_stacked(&text);
            assert_eq!(
                values,
                [
                    "team-alpha".to_string(),
                    "http://127.0.0.1:8000".to_string(),
                    "未启动".to_string(),
                    long_root.to_string(),
                    "/tmp/config/team-alpha".to_string(),
                ],
                "width {width} must keep the five stacked fields"
            );
            for header in TTY_HEADERS {
                assert!(
                    text.lines().any(|line| line.starts_with(header)),
                    "stacked output at width {width} should label {header}"
                );
            }
            for forbidden in [
                "运行码",
                "类型",
                "提示",
                "下一步",
                "设置页未启动",
                "…",
                "...",
            ] {
                assert!(!text.contains(forbidden), "width {width}: {forbidden}");
            }
            assert!(
                text.lines().all(|line| display_width(line) <= width),
                "stacked line exceeds width {width}"
            );
        }

        // 46 columns is the exact table/stacked boundary.
        let table = render_instances(std::slice::from_ref(&row), OutputOptions::tty(46));
        assert!(
            table.lines().next().unwrap().contains("主地址"),
            "46 columns must keep the five-column table header"
        );
        let (cells, _) = parse_table_cells(&table);
        assert_eq!(cells[0], "team-alpha");
        assert_eq!(cells[4], "/tmp/config/team-alpha");
        assert!(table.lines().all(|line| display_width(line) <= 46));
    }

    #[test]
    fn not_started_settings_are_minimal_in_tty() {
        let text = render_instances(&[short_record("team-alpha", "")], OutputOptions::tty(160));
        assert!(text.contains("未启动"));
        assert!(!text.contains("mirador settings-link"));
        assert!(!text.contains("下一步"));
        assert!(!text.contains("设置页未启动"));
        assert!(!text.contains("提示"));
    }

    #[test]
    fn wide_cjk_names_are_wrapped_by_display_columns() {
        let unit = "团队-alpha-很长的运行单元名称";
        let row = record(unit, "/tmp/根目录/项目", "/tmp/配置/单元", "");
        let text = render_instances(&[row], OutputOptions::tty(60));
        for line in text.lines() {
            assert!(display_width(line) <= 60, "line too wide: {line}");
        }
        assert!(!text.contains('…'));
        let (cells, _) = parse_table_cells(&text);
        assert_eq!(cells[0], unit);
        assert_eq!(cells[3], "/tmp/根目录/项目");
        assert_eq!(cells[4], "/tmp/配置/单元");
    }

    #[test]
    fn multiple_rows_keep_their_own_values() {
        let rows = [
            record("alpha", "/tmp/a", "/tmp/config/alpha", ""),
            record(
                "beta",
                "/tmp/b",
                "/tmp/config/beta",
                "http://127.0.0.1:9001",
            ),
        ];
        let text = render_instances(&rows, OutputOptions::tty(120));
        assert!(text.contains("alpha"));
        assert!(text.contains("beta"));
        assert!(text.contains("http://127.0.0.1:9001"));
        assert!(text.contains("未启动"));
        assert_eq!(text.matches("运行单元").count(), 1, "one header only");
        assert!(text.lines().all(|line| display_width(line) <= 120));
    }

    #[test]
    fn empty_output_and_script_formats_stay_compatible() {
        assert_eq!(
            render_instances(&[], OutputOptions::plain()),
            "没有正在运行的 mirador 实例\n"
        );
        assert_eq!(render_instances(&[], OutputOptions::json()), "[]\n");

        let long_root = "/Users/someone/very/deep/workspace/with/a/long/project/root";
        let long_dir = "/Users/someone/very/deep/workspace/config/instances/team-alpha";
        let row = record("team-alpha", long_root, long_dir, "");
        let tsv = render_instances(std::slice::from_ref(&row), OutputOptions::plain());
        let lines: Vec<&str> = tsv.lines().collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0], TSV_HEADER);
        let cells: Vec<&str> = lines[1].split('\t').collect();
        assert_eq!(cells.len(), 5);
        assert_eq!(cells[0], "team-alpha");
        assert_eq!(cells[1], long_root);
        assert_eq!(cells[2], "http://127.0.0.1:8000");
        assert_eq!(cells[3], "未启动（mirador settings-link team-alpha）");
        assert_eq!(cells[4], long_dir);

        let json = render_instances(&[row], OutputOptions::json());
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        let item = &value.as_array().unwrap()[0];
        assert_eq!(item["unit"], "team-alpha");
        assert_eq!(item["root"], long_root);
        assert_eq!(item["config_dir"], long_dir);
        assert_eq!(item["settings_started"], false);
        assert_eq!(item["settings_origin"], "");
        assert_eq!(
            item["settings_link_command"],
            "mirador settings-link team-alpha"
        );
        // Stable public identity/path fields the harness consumes instead of
        // reading the private run/<code>.toml record.
        assert_eq!(item["code"], "wxyz6789");
        assert_eq!(item["profile"], "team-alpha");
        assert_eq!(item["pid"], 4242);
        assert_eq!(item["config_id"], "team-alpha");
        assert_eq!(item["main_port"], 8000);
        assert_eq!(item["settings_port"], serde_json::Value::Null);
        assert_eq!(item["settings_path"], format!("{long_dir}/settings.toml"));
        assert_eq!(item["lock_path"], "/tmp/run/locks/test.lock");
        assert_eq!(item["version"], "test");
        assert!(item["started_unix"].is_u64());
        // Removed legacy record keys never appear in the public JSON protocol.
        for removed in ["html_port", "trusted", "security_level", "root_legacy"] {
            assert!(item.get(removed).is_none(), "unexpected {removed}");
        }
        assert!(item.get("kind").is_none());
    }

    #[test]
    fn tty_width_fallback_sources_are_distinct_and_clamped() {
        assert_eq!(
            resolve_terminal_width(Some("80"), Some(120)),
            (80, WidthSource::Columns)
        );
        assert_eq!(
            resolve_terminal_width(Some("30"), Some(120)),
            (40, WidthSource::Columns),
            "COLUMNS is clamped to the 40-column floor"
        );
        // Invalid COLUMNS falls back to the ioctl width, not to the default.
        assert_eq!(
            resolve_terminal_width(Some("abc"), Some(80)),
            (80, WidthSource::Ioctl)
        );
        assert_eq!(
            resolve_terminal_width(Some("0"), Some(80)),
            (80, WidthSource::Ioctl)
        );
        // Missing COLUMNS also uses the ioctl width when the terminal has one.
        assert_eq!(
            resolve_terminal_width(None, Some(60)),
            (60, WidthSource::Ioctl)
        );
        assert_eq!(
            resolve_terminal_width(None, Some(30)),
            (40, WidthSource::Ioctl),
            "ioctl width is clamped to the floor"
        );
        // No usable COLUMNS or ioctl width uses the fixed 100-column default.
        assert_eq!(
            resolve_terminal_width(Some("abc"), None),
            (100, WidthSource::Default)
        );
        assert_eq!(
            resolve_terminal_width(Some("0"), Some(0)),
            (100, WidthSource::Default)
        );
        assert_eq!(
            resolve_terminal_width(None, None),
            (100, WidthSource::Default)
        );
    }
}

#[path = "ops/run_07_settings_link.rs"]
mod run_07_settings_link;
#[path = "ops/run_08_global_settings.rs"]
mod run_08_global_settings;
#[path = "ops/run_09_settings_lifecycle.rs"]
mod run_09_settings_lifecycle;
#[path = "ops/support.rs"]
mod support;
