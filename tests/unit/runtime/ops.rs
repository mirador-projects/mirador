//! RUN-10: `mirador instances` rendering contract.

use mirador::instance::RuntimeRecord;
use mirador::instances_cli::{OutputOptions, render_instances};
use mirador::roots::RootSet;

const TTY_HEADERS: [&str; 5] = ["运行单元", "主地址", "设置页地址", "根目录", "配置目录"];
const TSV_HEADER: &str = "运行单元\t根目录\t主地址\t设置页地址\t配置目录";

fn record(unit: &str, root: &str, config_dir: &str, settings_origin: &str) -> RuntimeRecord {
    RuntimeRecord {
        code: "wxyz6789".to_string(),
        profile: Some(unit.to_string()),
        pid: 4242,
        started_unix: 1,
        version: "test".to_string(),
        roots: RootSet::single_default(root.into()),
        default_root: None,
        config_id: Some(unit.to_string()),
        config_dir: Some(config_dir.to_string()),
        settings_path: Some(format!("{config_dir}/settings.toml")),
        lock_path: "/tmp/run/locks/test.lock".to_string(),
        main_origin: "http://127.0.0.1:8000".to_string(),
        main_port: 8000,
        settings_origin: settings_origin.to_string(),
        settings_port: None,
        effective: None,
    }
}

fn short_record(unit: &str, settings_origin: &str) -> RuntimeRecord {
    record(
        unit,
        "/tmp/root",
        &format!("/tmp/config/{unit}"),
        settings_origin,
    )
}

fn is_wide(code: u32) -> bool {
    matches!(
        code,
        0x1100..=0x115f
            | 0x2e80..=0x303e
            | 0x3041..=0x33ff
            | 0x3400..=0x4dbf
            | 0x4e00..=0x9fff
            | 0xa000..=0xa4cf
            | 0xac00..=0xd7a3
            | 0xf900..=0xfaff
            | 0xfe30..=0xfe4f
            | 0xff00..=0xff60
            | 0xffe0..=0xffe6
            | 0x1f300..=0x1faff
            | 0x20000..=0x3fffd
    )
}

fn char_width(ch: char) -> usize {
    let code = ch as u32;
    if code < 0x20 || (0x7f..0xa0).contains(&code) {
        0
    } else if is_wide(code) {
        2
    } else {
        1
    }
}

fn display_width(text: &str) -> usize {
    text.chars().map(char_width).sum()
}

fn byte_at_col(line: &str, target: usize) -> usize {
    let mut col = 0usize;
    for (index, ch) in line.char_indices() {
        if col >= target {
            return index;
        }
        col += char_width(ch);
    }
    line.len()
}

fn slice_columns(line: &str, start: usize, end: usize) -> String {
    let start_byte = byte_at_col(line, start);
    let end_byte = byte_at_col(line, end);
    line[start_byte..end_byte].trim_end().to_string()
}

fn header_starts(header_line: &str) -> [usize; 5] {
    TTY_HEADERS.map(|header| {
        let byte = header_line
            .find(header)
            .unwrap_or_else(|| panic!("header {header} missing from {header_line:?}"));
        display_width(&header_line[..byte])
    })
}

fn parse_table_cells(text: &str) -> ([String; 5], Vec<String>) {
    let mut lines = text.lines();
    let header = lines.next().expect("header line");
    let starts = header_starts(header);
    let mut cells: [String; 5] = std::array::from_fn(|_| String::new());
    let remaining: Vec<String> = lines.map(str::to_string).collect();
    for line in &remaining {
        for (column, start) in starts.iter().enumerate() {
            let end = if column + 1 < starts.len() {
                starts[column + 1] - 2
            } else {
                display_width(line)
            };
            cells[column].push_str(&slice_columns(line, *start, end));
        }
    }
    (cells, remaining)
}

fn parse_stacked(text: &str) -> [String; 5] {
    let label_width = TTY_HEADERS
        .iter()
        .map(|header| display_width(header))
        .max()
        .unwrap_or(0);
    let value_start = label_width + 2;
    let mut values: [String; 5] = std::array::from_fn(|_| String::new());
    let mut current: Option<usize> = None;
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let label = slice_columns(line, 0, label_width);
        if !label.is_empty() {
            current = TTY_HEADERS.iter().position(|header| *header == label);
        }
        let value = slice_columns(line, value_start, display_width(line));
        if let Some(index) = current {
            values[index].push_str(&value);
        }
    }
    values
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
        let text = render_instances(&[row], OutputOptions::tty(40));
        let values = parse_stacked(&text);
        assert_eq!(
            values,
            [
                "team-alpha".to_string(),
                "http://127.0.0.1:8000".to_string(),
                "未启动".to_string(),
                long_root.to_string(),
                "/tmp/config/team-alpha".to_string(),
            ]
        );
        for header in TTY_HEADERS {
            assert!(
                text.lines().any(|line| line.starts_with(header)),
                "stacked output should label {header}"
            );
        }
        for forbidden in ["运行码", "类型", "提示", "下一步", "设置页未启动", "…"]
        {
            assert!(!text.contains(forbidden));
        }
        assert!(text.lines().all(|line| display_width(line) <= 40));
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
        assert!(item.get("kind").is_none());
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
