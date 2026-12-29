//! Identity probe for formatter executables chosen in global settings.
//!
//! The settings page accepts either a server-side path or an uploaded file for
//! each supported formatter command. Before those values are written we run the
//! executable briefly (`--version`, then `--help`, then `-h`) and check that its
//! output names the expected tool. This catches uploading the wrong binary (or
//! pointing a slot at an unrelated program) without relying on file names.

use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

/// Total wall-clock budget for all probes of one formatter field.
const PROBE_BUDGET: Duration = Duration::from_secs(2);
/// Upper bound for captured stdout+stderr per probe (a help page is much smaller).
const PROBE_OUTPUT_LIMIT: usize = 64 * 1024;

/// Case-insensitive marker that identifies the expected formatter in the
/// output of its version/help command. `None` means the command is not one of
/// the supported system tools.
pub fn formatter_probe_marker(command: &str) -> Option<&'static str> {
    match command {
        "biome" => Some("biome"),
        "rustfmt" => Some("rustfmt"),
        "gofmt" => Some("gofmt"),
        "ruff" => Some("ruff"),
        "clang-format" => Some("clang-format"),
        "shfmt" => Some("shfmt"),
        "fish_indent" => Some("fish_indent"),
        "stylua" => Some("stylua"),
        "tombi" => Some("tombi"),
        _ => None,
    }
}

const PROBE_ARGS: &[&str] = &["--version", "--help", "-h"];

/// True when `program` identifies itself as `command` within the probe budget.
/// Missing/invalid executables, non-zero exits without a matching marker, and
/// timeouts all return `false`.
pub async fn verify_formatter_identity(command: &str, program: &Path) -> bool {
    let Some(marker) = formatter_probe_marker(command) else {
        return false;
    };
    let deadline = Instant::now() + PROBE_BUDGET;
    for args in PROBE_ARGS {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        if let Some(output) = probe_output(command, program, args, remaining).await {
            let lower = String::from_utf8_lossy(&output).to_ascii_lowercase();
            if lower.contains(marker) {
                return true;
            }
        }
    }
    false
}

/// Run one probe attempt with a clean environment similar to the formatter
/// sandbox: PATH/HOME (and SystemRoot on Windows) plus fixed color/locale
/// overrides; no inherited credentials. The child is killed on timeout/drop.
async fn probe_output(
    command: &str,
    program: &Path,
    arg: &str,
    budget: Duration,
) -> Option<Vec<u8>> {
    let mut cmd = Command::new(program);
    cmd.arg(arg)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env_clear()
        .kill_on_drop(true);
    if let Some(path) = std::env::var_os("PATH") {
        cmd.env("PATH", path);
    }
    if let Some(home) = std::env::var_os("HOME") {
        cmd.env("HOME", home);
    }
    #[cfg(windows)]
    if let Some(root) = std::env::var_os("SystemRoot") {
        cmd.env("SystemRoot", root);
    }
    cmd.env("NO_COLOR", "1")
        .env("TERM", "dumb")
        .env("CLICOLOR", "0");
    if command == "tombi" {
        cmd.env("TOMBI_OFFLINE", "true");
    }
    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let stderr = child.stderr.take()?;
    let collected = async move {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let _ = tokio::join!(
            read_limited(stdout, &mut out),
            read_limited(stderr, &mut err)
        );
        let _ = child.wait().await;
        out.extend_from_slice(&err);
        out
    };
    tokio::time::timeout(budget, collected).await.ok()
}

async fn read_limited<R: AsyncRead + Unpin>(mut reader: R, out: &mut Vec<u8>) {
    let mut buf = [0u8; 4096];
    let mut remaining = PROBE_OUTPUT_LIMIT;
    while remaining > 0 {
        let want = remaining.min(buf.len());
        match reader.read(&mut buf[..want]).await {
            Ok(0) | Err(_) => break,
            Ok(count) => {
                out.extend_from_slice(&buf[..count]);
                remaining -= count;
            }
        }
    }
}
