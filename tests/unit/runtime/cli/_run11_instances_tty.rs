//! RUN-11 TTY rendering checks for multi-root `instances` output.
//!
//! Split from `run_11_multi_root_cli.rs` to keep every test file under the
//! 1500-line ceiling; the table-cell helpers mirror the RUN-10 contract.

use std::path::PathBuf;

use mirador::instances_cli::{OutputOptions, render_instances};
use mirador::roots::RootSet;

use super::run_11_multi_root_cli::{entry, instance_record};

const TTY_HEADERS: [&str; 5] = ["运行单元", "主地址", "设置页地址", "根目录", "配置目录"];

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

fn parse_table_cells(text: &str) -> [String; 5] {
    let mut lines = text.lines();
    let header = lines.next().expect("header line");
    let starts: [usize; 5] = TTY_HEADERS.map(|header_name| {
        let byte = header
            .find(header_name)
            .unwrap_or_else(|| panic!("header {header_name} missing from {header:?}"));
        display_width(&header[..byte])
    });
    let mut cells: [String; 5] = std::array::from_fn(|_| String::new());
    for line in lines {
        for (column, start) in starts.iter().enumerate() {
            let end = if column + 1 < starts.len() {
                starts[column + 1] - 2
            } else {
                display_width(line)
            };
            cells[column].push_str(&slice_columns(line, *start, end));
        }
    }
    cells
}

#[test]
fn render_instances_tty_shows_multi_root_column_and_wraps_without_truncation() {
    let multi = instance_record(
        "team",
        RootSet::from_entries(vec![
            entry("文档资料合集", "/srv/docs"),
            entry("设计稿归档", "/srv/design"),
            entry("第三根目录", "/srv/third"),
        ])
        .unwrap(),
        "",
    );
    let single = instance_record(
        "solo",
        RootSet::single_default(PathBuf::from("/srv/solo")),
        "",
    );

    // Wide terminal: the root column lists the root count and names in order.
    let wide = render_instances(&[multi.clone(), single.clone()], OutputOptions::tty(200));
    let header = wide.lines().next().unwrap();
    for (index, name) in TTY_HEADERS.iter().enumerate() {
        let at = header
            .find(name)
            .unwrap_or_else(|| panic!("missing header {name} in {header:?}"));
        if index > 0 {
            let previous = TTY_HEADERS[index - 1];
            let previous_at = header.find(previous).unwrap();
            assert!(previous_at < at, "header order changed: {header}");
        }
    }
    assert!(
        wide.contains("3 个根：文档资料合集、设计稿归档、第三根目录"),
        "{wide}"
    );
    assert!(wide.contains("/srv/solo"), "{wide}");
    assert!(!wide.contains('…'), "{wide}");
    for line in wide.lines() {
        assert!(
            display_width(line) <= 200,
            "wide line exceeds width: {line}"
        );
    }

    // Narrow terminal: the same five columns wrap inside their column and the
    // wrapped cells reconstruct the complete multi-root value.
    let expected_root_column = "3 个根：文档资料合集、设计稿归档、第三根目录";
    for width in [100usize, 80, 60] {
        let text = render_instances(std::slice::from_ref(&multi), OutputOptions::tty(width));
        for line in text.lines() {
            assert!(
                display_width(line) <= width,
                "line exceeds width {width}: {line}"
            );
        }
        assert!(
            !text.contains('…'),
            "no truncation at width {width}: {text}"
        );
        let cells = parse_table_cells(&text);
        assert_eq!(cells[0], "team", "width {width}");
        assert_eq!(cells[1], "http://127.0.0.1:8000", "width {width}");
        assert_eq!(cells[2], "未启动", "width {width}");
        assert_eq!(cells[3], expected_root_column, "width {width}");
        assert_eq!(cells[4], "/tmp/config/instances/team", "width {width}");
    }

    // A single root still renders its path in the root column.
    let text = render_instances(&[single], OutputOptions::tty(160));
    let cells = parse_table_cells(&text);
    assert_eq!(cells[0], "solo");
    assert_eq!(cells[3], "/srv/solo");
}
