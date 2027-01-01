//! RUN-11 TTY rendering checks for multi-root `instances` output.
//!
//! Split from `run_11_multi_root_cli.rs` to keep every test file under the
//! 1500-line ceiling; the table-cell helpers are shared with RUN-10.

use std::path::PathBuf;

use mirador::test_support::instances_cli::{OutputOptions, render_instances};
use mirador::test_support::roots::RootSet;

use super::run_11_multi_root_cli::{entry, instance_record};

use crate::shared::{TTY_HEADERS, display_width, parse_table_cells};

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
        let (cells, _) = parse_table_cells(&text);
        assert_eq!(cells[0], "team", "width {width}");
        assert_eq!(cells[1], "http://127.0.0.1:8000", "width {width}");
        assert_eq!(cells[2], "未启动", "width {width}");
        assert_eq!(cells[3], expected_root_column, "width {width}");
        assert_eq!(cells[4], "/tmp/config/instances/team", "width {width}");
    }

    // A single root still renders its path in the root column.
    let text = render_instances(&[single], OutputOptions::tty(160));
    let (cells, _) = parse_table_cells(&text);
    assert_eq!(cells[0], "solo");
    assert_eq!(cells[3], "/srv/solo");
}
