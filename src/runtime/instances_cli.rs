//! `mirador instances` output rendering.
//!
//! Instance discovery and liveness checks stay in [`crate::runtime::instance`]; this
//! module only formats the live runtime records for the CLI:
//!
//! * non-TTY (pipes/scripts): the five-column TSV with full values;
//! * `--json`: full values plus settings-page state for scripting;
//! * TTY: a docker-images-style table in five columns. Long values wrap inside
//!   their column instead of being truncated. When the terminal is too narrow
//!   for the header row, the same five fields are stacked as labelled lines.

use std::io::{IsTerminal, Write};

use anyhow::Context;
use serde::Serialize;

use crate::runtime::instance::RuntimeRecord;

/// Fallback when neither `COLUMNS` nor the terminal ioctl reports a width.
const DEFAULT_WIDTH: usize = 100;
/// Floor for absurdly narrow terminals; a floor narrower than this would make
/// the five-field fallback unreadable.
const MIN_WIDTH: usize = 40;
const COLUMN_GAP: usize = 2;
const TSV_HEADER: &str = "运行单元\t根目录\t主地址\t设置页地址\t配置目录";
/// Human-facing TTY order, matching the CLI's documented field order.
const HEADERS: [&str; 5] = ["运行单元", "主地址", "设置页地址", "根目录", "配置目录"];
/// Comfortable upper bounds used while shrinking a too-wide table: origins
/// stay readable first, and the remaining width is shared by the paths.
const PREFERRED_MAX: [usize; 5] = [16, 28, 32, 24, 24];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutputOptions {
    pub json: bool,
    pub tty: bool,
    pub width: usize,
}

impl OutputOptions {
    pub fn plain() -> Self {
        Self {
            json: false,
            tty: false,
            width: 0,
        }
    }

    pub fn json() -> Self {
        Self {
            json: true,
            tty: false,
            width: 0,
        }
    }

    pub fn tty(width: usize) -> Self {
        Self {
            json: false,
            tty: true,
            width,
        }
    }
}

#[derive(Debug, Serialize)]
struct InstanceRow {
    unit: String,
    /// Public identity of the run unit launched for this instance.
    code: String,
    /// Run-unit profile name; `null` only for records written without one.
    profile: Option<String>,
    pid: u32,
    started_unix: u64,
    version: String,
    /// Single root path; `null` when the instance serves multiple roots.
    root: Option<String>,
    /// Ordered root list in all cases (one entry for single-root instances).
    roots: Vec<InstanceRoot>,
    #[serde(skip)]
    root_column: String,
    main_origin: String,
    main_port: u16,
    settings_origin: String,
    settings_port: Option<u16>,
    settings_started: bool,
    settings_link_command: String,
    config_id: Option<String>,
    config_dir: String,
    settings_path: Option<String>,
    lock_path: String,
    default_root: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
struct InstanceRoot {
    name: String,
    path: String,
}

fn root_column(roots: &[InstanceRoot]) -> String {
    match roots {
        [] => "—".to_string(),
        [single] => single.path.clone(),
        many => {
            let names: Vec<&str> = many.iter().map(|root| root.name.as_str()).collect();
            format!("{} 个根：{}", many.len(), names.join("、"))
        }
    }
}

fn row_from_record(record: &RuntimeRecord) -> InstanceRow {
    let config_dir = record.config_dir.clone().unwrap_or_else(|| "—".to_string());
    let settings_origin = record.settings_origin.trim().to_string();
    let link_name = record.profile.clone().unwrap_or_else(|| {
        record
            .config_dir
            .as_deref()
            .and_then(|dir| std::path::Path::new(dir).file_name())
            .and_then(|name| name.to_str())
            .map(str::to_string)
            .unwrap_or_else(|| record.code.clone())
    });
    let roots: Vec<InstanceRoot> = record
        .roots
        .iter()
        .map(|entry| InstanceRoot {
            name: entry.name.as_str().to_string(),
            path: entry.path.to_string_lossy().to_string(),
        })
        .collect();
    let root = match roots.as_slice() {
        [single] => Some(single.path.clone()),
        _ => None,
    };
    InstanceRow {
        settings_started: !settings_origin.is_empty(),
        settings_link_command: format!("mirador settings-link {link_name}"),
        unit: link_name,
        code: record.code.clone(),
        profile: record.profile.clone(),
        pid: record.pid,
        started_unix: record.started_unix,
        version: record.version.clone(),
        root,
        root_column: root_column(&roots),
        roots,
        main_origin: record.main_origin.clone(),
        main_port: record.main_port,
        settings_origin,
        settings_port: record.settings_port,
        config_id: record.config_id.clone(),
        config_dir,
        settings_path: record.settings_path.clone(),
        lock_path: record.lock_path.clone(),
        default_root: record.default_root.clone(),
    }
}

/// Render `mirador instances` output for the given records.
pub fn render_instances(records: &[RuntimeRecord], options: OutputOptions) -> String {
    let rows: Vec<InstanceRow> = records.iter().map(row_from_record).collect();
    if options.json {
        let text = serde_json::to_string_pretty(&rows).unwrap_or_else(|_| "[]".to_string());
        return format!("{text}\n");
    }
    if rows.is_empty() {
        return "没有正在运行的 mirador 实例\n".to_string();
    }
    if !options.tty {
        return render_tsv(&rows);
    }
    let width = options.width.max(MIN_WIDTH);
    if width < header_min_total() {
        render_stacked(&rows, width)
    } else {
        render_table(&rows, width)
    }
}

/// Print records to stdout, picking TSV/JSON or the terminal layout.
pub fn print_instances(records: &[RuntimeRecord], json: bool) -> anyhow::Result<()> {
    let tty = std::io::stdout().is_terminal();
    let width = if tty { terminal_width() } else { 0 };
    let text = render_instances(records, OutputOptions { json, tty, width });
    let mut stdout = std::io::stdout().lock();
    stdout
        .write_all(text.as_bytes())
        .context("无法写入终端输出")?;
    stdout.flush().context("无法刷新终端输出")?;
    Ok(())
}

/// Where the effective TTY width came from. Kept observable so tests can tell
/// an ioctl fallback apart from the fixed default width.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WidthSource {
    /// Valid positive `COLUMNS` value (clamped to the 40-column floor).
    Columns,
    /// Invalid or missing `COLUMNS`; terminal ioctl reported positive width.
    Ioctl,
    /// Invalid or missing `COLUMNS` and no ioctl width; fixed 100 columns.
    Default,
}

/// Resolve the TTY width from explicit inputs. `COLUMNS` wins when it is a
/// positive integer; otherwise a positive ioctl width wins; otherwise the
/// 100-column default applies. Every source is clamped to `MIN_WIDTH`.
pub fn resolve_terminal_width(columns: Option<&str>, ioctl: Option<usize>) -> (usize, WidthSource) {
    if let Some(value) = columns
        && let Ok(width) = value.trim().parse::<usize>()
        && width > 0
    {
        return (width.max(MIN_WIDTH), WidthSource::Columns);
    }
    if let Some(width) = ioctl
        && width > 0
    {
        return (width.max(MIN_WIDTH), WidthSource::Ioctl);
    }
    (DEFAULT_WIDTH, WidthSource::Default)
}

fn terminal_width() -> usize {
    let columns = std::env::var("COLUMNS").ok();
    #[cfg(unix)]
    let ioctl = unix_terminal_width();
    #[cfg(not(unix))]
    let ioctl = None;
    resolve_terminal_width(columns.as_deref(), ioctl).0
}

#[cfg(unix)]
fn unix_terminal_width() -> Option<usize> {
    use std::os::fd::AsRawFd;

    let stdout = std::io::stdout();
    let mut size: libc::winsize = unsafe { std::mem::zeroed() };
    // SAFETY: TIOCGWINSZ writes a `winsize` into the valid `size` pointer.
    let result = unsafe { libc::ioctl(stdout.as_raw_fd(), libc::TIOCGWINSZ, &mut size) };
    if result == 0 && size.ws_col > 0 {
        Some(size.ws_col as usize)
    } else {
        None
    }
}

fn render_tsv(rows: &[InstanceRow]) -> String {
    let mut out = String::from(TSV_HEADER);
    out.push('\n');
    for row in rows {
        let settings = settings_cell(row);
        let cells = [
            row.unit.as_str(),
            row.root_column.as_str(),
            row.main_origin.as_str(),
            settings.as_str(),
            row.config_dir.as_str(),
        ];
        out.push_str(&cells.join("\t"));
        out.push('\n');
    }
    out
}

fn settings_cell(row: &InstanceRow) -> String {
    if row.settings_started {
        row.settings_origin.clone()
    } else {
        format!("未启动（{}）", row.settings_link_command)
    }
}

fn tty_settings(row: &InstanceRow) -> &str {
    if row.settings_started {
        row.settings_origin.as_str()
    } else {
        "未启动"
    }
}

fn table_cells(row: &InstanceRow) -> [&str; 5] {
    [
        row.unit.as_str(),
        row.main_origin.as_str(),
        tty_settings(row),
        row.root_column.as_str(),
        row.config_dir.as_str(),
    ]
}

fn char_width(ch: char) -> usize {
    let code = ch as u32;
    if code < 0x20 || (0x7f..0xa0).contains(&code) {
        return 0;
    }
    if is_wide_char(code) { 2 } else { 1 }
}

fn is_wide_char(code: u32) -> bool {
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

fn display_width(text: &str) -> usize {
    text.chars().map(char_width).sum()
}

fn pad_cell(cell: &str, width: usize) -> String {
    let padding = width.saturating_sub(display_width(cell));
    format!("{cell}{}", " ".repeat(padding))
}

/// Width required to render the five headers side by side with gaps.
fn header_min_total() -> usize {
    HEADERS
        .iter()
        .map(|header| display_width(header))
        .sum::<usize>()
        + COLUMN_GAP * (HEADERS.len() - 1)
}

fn natural_widths(rows: &[InstanceRow]) -> [usize; 5] {
    let mut widths = HEADERS.map(display_width);
    for row in rows {
        for (index, cell) in table_cells(row).iter().enumerate() {
            widths[index] = widths[index].max(display_width(cell));
        }
    }
    widths
}

fn compute_widths(rows: &[InstanceRow], width: usize) -> [usize; 5] {
    fit_widths(natural_widths(rows), width)
}

fn fit_widths(natural: [usize; 5], width: usize) -> [usize; 5] {
    let gaps = COLUMN_GAP * (HEADERS.len() - 1);
    let available = width.saturating_sub(gaps);
    if natural.iter().sum::<usize>() <= available {
        return natural;
    }
    let mins = HEADERS.map(display_width);
    let preferred = std::array::from_fn(|index| natural[index].min(PREFERRED_MAX[index]));
    let preferred_total: usize = preferred.iter().sum();
    if preferred_total <= available {
        return grow_to_fill(preferred, &natural, available - preferred_total);
    }
    shrink_widths(&mins, &preferred, available)
}

fn grow_to_fill(mut widths: [usize; 5], natural: &[usize; 5], mut remaining: usize) -> [usize; 5] {
    while remaining > 0 {
        let mut progressed = false;
        for (index, width) in widths.iter_mut().enumerate() {
            if remaining == 0 {
                break;
            }
            if *width < natural[index] {
                *width += 1;
                remaining -= 1;
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
    }
    widths
}

fn shrink_widths(mins: &[usize; 5], preferred: &[usize; 5], available: usize) -> [usize; 5] {
    let min_total: usize = mins.iter().sum();
    if available <= min_total {
        return *mins;
    }
    let extra_available = available - min_total;
    let extra_preferred: [usize; 5] =
        std::array::from_fn(|index| preferred[index].saturating_sub(mins[index]));
    let total_extra: usize = extra_preferred.iter().sum();
    if total_extra == 0 {
        return *mins;
    }
    let mut extras = [0usize; 5];
    let mut remainders = [0usize; 5];
    for index in 0..HEADERS.len() {
        let numerator = extra_available * extra_preferred[index];
        extras[index] = numerator / total_extra;
        remainders[index] = numerator % total_extra;
    }
    let mut leftover = extra_available - extras.iter().sum::<usize>();
    let mut order: Vec<usize> = (0..HEADERS.len()).collect();
    order.sort_by(|&left, &right| {
        remainders[right]
            .cmp(&remainders[left])
            .then(left.cmp(&right))
    });
    for index in order {
        if leftover == 0 {
            break;
        }
        if extras[index] < extra_preferred[index] {
            extras[index] += 1;
            leftover -= 1;
        }
    }
    std::array::from_fn(|index| mins[index] + extras[index])
}

fn wrap_text(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let mut lines = Vec::new();
    let mut line = String::new();
    let mut used = 0usize;
    for ch in text.chars() {
        let cell_width = char_width(ch);
        if used > 0 && used + cell_width > width {
            lines.push(std::mem::take(&mut line));
            used = 0;
        }
        line.push(ch);
        used += cell_width;
    }
    if !line.is_empty() || lines.is_empty() {
        lines.push(line);
    }
    lines
}

fn render_cells(cells: &[&str; 5], widths: &[usize; 5]) -> String {
    let wrapped: Vec<Vec<String>> = cells
        .iter()
        .zip(widths.iter())
        .map(|(cell, width)| wrap_text(cell, *width))
        .collect();
    let height = wrapped.iter().map(Vec::len).max().unwrap_or(1);
    let gap = " ".repeat(COLUMN_GAP);
    let mut out = String::new();
    for line_index in 0..height {
        let mut line = String::new();
        for (column, cell_lines) in wrapped.iter().enumerate() {
            if column > 0 {
                line.push_str(&gap);
            }
            let cell = cell_lines.get(line_index).map(String::as_str).unwrap_or("");
            line.push_str(&pad_cell(cell, widths[column]));
        }
        out.push_str(line.trim_end());
        out.push('\n');
    }
    out
}

fn render_table(rows: &[InstanceRow], width: usize) -> String {
    let widths = compute_widths(rows, width);
    let mut out = render_cells(&HEADERS, &widths);
    for row in rows {
        out.push_str(&render_cells(&table_cells(row), &widths));
    }
    out
}

/// Extremely narrow terminals cannot fit the header row even with every value
/// wrapped. Keep the same five fields, but stack each field as label + value.
fn render_stacked(rows: &[InstanceRow], width: usize) -> String {
    let label_width = HEADERS
        .iter()
        .map(|header| display_width(header))
        .max()
        .unwrap_or(0);
    let value_width = width.saturating_sub(label_width + COLUMN_GAP).max(1);
    let gap = " ".repeat(COLUMN_GAP);
    let mut out = String::new();
    for (row_index, row) in rows.iter().enumerate() {
        if row_index > 0 {
            out.push('\n');
        }
        for (label, value) in HEADERS.iter().zip(table_cells(row)) {
            for (line_index, line) in wrap_text(value, value_width).iter().enumerate() {
                let prefix = if line_index == 0 {
                    pad_cell(label, label_width)
                } else {
                    " ".repeat(label_width)
                };
                out.push_str(format!("{prefix}{gap}{line}").trim_end());
                out.push('\n');
            }
        }
    }
    out
}
