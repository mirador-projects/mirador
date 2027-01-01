//! Shared helpers for runtime unit tests (RUN-01..RUN-11).
//!
//! The TTY table contract, runtime-record builders, hashing helper and the
//! restart-request assertions live here so RUN-05/RUN-09 and the RUN-10/RUN-11
//! rendering tests do not carry private copies. Feature modules keep their own
//! `mod` names and test entry points.

use std::path::Path;

use mirador::test_support::instance::{
    InstanceLock, RuntimeRecord, cleanup_stale_runtime, request_restart, restart_request_path,
    restart_request_pending, run_dir, take_restart_request, write_runtime,
};
use mirador::test_support::roots::RootSet;

pub const TTY_HEADERS: [&str; 5] = ["运行单元", "主地址", "设置页地址", "根目录", "配置目录"];

pub fn touch(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

pub fn minimal_root(dir: &Path) -> std::path::PathBuf {
    let root = dir.join("root");
    std::fs::create_dir_all(&root).unwrap();
    touch(&root.join("hello.md"), "# Hello\n");
    root
}

pub fn sha256_hex(text: &str) -> String {
    use sha2::{Digest, Sha256};
    use std::fmt::Write as _;
    let digest = Sha256::digest(text.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Parameterized builder for the runtime records used across runtime tests.
///
/// Defaults mirror a live `unit` record (`pid = 4242`, version `test`, loopback
/// origin `http://127.0.0.1:9000`, single `/tmp/root` root); callers override
/// only the fields their feature cares about.
#[derive(Clone)]
pub struct RecordSpec {
    pub code: String,
    pub profile: String,
    pub config_dir: String,
    pub lock_path: String,
    pub started_unix: u64,
    pub roots: RootSet,
    pub default_root: Option<String>,
    pub main_origin: String,
    pub main_port: u16,
    pub settings_origin: String,
}

impl RecordSpec {
    pub fn new(
        code: &str,
        profile: &str,
        config_dir: &Path,
        lock_path: &Path,
        started_unix: u64,
    ) -> Self {
        Self {
            code: code.to_string(),
            profile: profile.to_string(),
            config_dir: config_dir.to_string_lossy().to_string(),
            lock_path: lock_path.to_string_lossy().to_string(),
            started_unix,
            roots: RootSet::single_default("/tmp/root".into()),
            default_root: None,
            main_origin: "http://127.0.0.1:9000".to_string(),
            main_port: 9000,
            settings_origin: String::new(),
        }
    }

    pub fn roots(mut self, roots: RootSet) -> Self {
        self.roots = roots;
        self
    }

    pub fn default_root(mut self, root: &str) -> Self {
        self.default_root = Some(root.to_string());
        self
    }

    pub fn main_origin(mut self, origin: &str, port: u16) -> Self {
        self.main_origin = origin.to_string();
        self.main_port = port;
        self
    }

    pub fn settings_origin(mut self, origin: &str) -> Self {
        self.settings_origin = origin.to_string();
        self
    }

    pub fn build(self) -> RuntimeRecord {
        RuntimeRecord {
            code: self.code,
            profile: Some(self.profile.clone()),
            pid: 4242,
            started_unix: self.started_unix,
            version: "test".to_string(),
            roots: self.roots,
            default_root: self.default_root,
            config_id: Some(self.profile),
            config_dir: Some(self.config_dir.clone()),
            settings_path: Some(format!("{}/settings.toml", self.config_dir)),
            lock_path: self.lock_path,
            main_origin: self.main_origin,
            main_port: self.main_port,
            settings_origin: self.settings_origin,
            settings_port: None,
            effective: None,
        }
    }
}

/// Default record used by RUN-05/RUN-09 lifecycle tests.
pub fn record(code: &str, config_dir: &Path, lock_path: &Path, started: u64) -> RuntimeRecord {
    RecordSpec::new(code, "unit", config_dir, lock_path, started).build()
}

pub fn is_wide(code: u32) -> bool {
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

pub fn char_width(ch: char) -> usize {
    let code = ch as u32;
    if code < 0x20 || (0x7f..0xa0).contains(&code) {
        0
    } else if is_wide(code) {
        2
    } else {
        1
    }
}

pub fn display_width(text: &str) -> usize {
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

/// Reconstruct the five table cells from wrapped TTY output, plus raw lines.
pub fn parse_table_cells(text: &str) -> ([String; 5], Vec<String>) {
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

/// Reconstruct the five values of the stacked (narrow terminal) layout.
pub fn parse_stacked(text: &str) -> [String; 5] {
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

/// Shared restart-request mailbox assertions (RUN-05 and RUN-09).
pub fn assert_restart_request_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    std::fs::create_dir_all(run_dir(base)).unwrap();
    let path = restart_request_path(base, "abcd2345");
    assert_eq!(path, base.join("run/abcd2345.restart.toml"));
    assert!(path.ends_with("run/abcd2345.restart.toml"));
    assert!(!restart_request_pending(base, "abcd2345"));
    assert!(take_restart_request(base, "abcd2345").is_none());

    request_restart(base, "abcd2345", Some("unit")).unwrap();
    assert!(restart_request_pending(base, "abcd2345"));
    assert!(path.is_file());
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("profile = \"unit\""), "{text}");
    assert_eq!(
        take_restart_request(base, "abcd2345"),
        Some(Some("unit".to_string()))
    );
    assert!(!restart_request_pending(base, "abcd2345"));
    assert!(!path.exists());
    assert!(take_restart_request(base, "abcd2345").is_none());

    request_restart(base, "abcd2345", None).unwrap();
    assert_eq!(take_restart_request(base, "abcd2345"), Some(None));

    // Corrupt request files still trigger a request with the default profile.
    touch(&path, "not = [valid");
    assert!(restart_request_pending(base, "abcd2345"));
    assert_eq!(
        take_restart_request(base, "abcd2345"),
        Some(None),
        "a corrupt request still triggers a same-unit restart"
    );
    assert!(!path.exists());
}

/// Shared live/dead restart-request cleanup assertions (RUN-05 and RUN-09).
pub fn assert_cleanup_preserves_live_restart_request() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path();
    let config = base.join("instances/live");
    std::fs::create_dir_all(&config).unwrap();
    let lock = InstanceLock::acquire_code(base, "abcd2345").unwrap();
    let rec = record("abcd2345", &config, lock.path(), 10);
    let guard = write_runtime(base, &rec).unwrap();
    request_restart(base, "abcd2345", Some("unit")).unwrap();
    request_restart(base, "dead2345", Some("dead")).unwrap();
    let live_request = restart_request_path(base, "abcd2345");
    let dead_request = restart_request_path(base, "dead2345");
    cleanup_stale_runtime(base);
    assert!(
        live_request.is_file() && restart_request_pending(base, "abcd2345"),
        "a live code keeps its pending restart request through cleanup"
    );
    assert!(
        !dead_request.exists(),
        "a restart request for a dead code is cleaned up"
    );
    drop(guard);
    drop(lock);
    cleanup_stale_runtime(base);
    assert!(
        !live_request.exists(),
        "the request is removed after its code stops being live"
    );
}
