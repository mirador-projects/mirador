//! Identity probe for formatter executables chosen in global settings.
//!
//! The settings page accepts either a server-side path or an uploaded file for
//! each supported formatter command. Before those values are written we run the
//! executable briefly (`--version`, then `--help`, then `-h`) and check that its
//! output names the expected tool. This catches uploading the wrong binary (or
//! pointing a slot at an unrelated program) without relying on file names.
//!
//! The supported commands, their expected markers and their tool-specific
//! environment overrides are derived from `SYSTEM_TOOLS` (`discovery.rs`), and
//! probe children use the same sandboxed environment as formatter execution
//! (`format_env::apply_formatter_env`), so the two paths cannot drift apart.

use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

use crate::domain::plugin::discovery::{PluginHostEnv, probe_marker, tool_env_for_command};
use crate::domain::plugin::format_env::{FormatterProcessEnv, apply_formatter_env};

/// Total wall-clock budget for all probes of one formatter field.
///
/// Five seconds keeps a slow first invocation under heavy CPU load (for
/// example a full parallel test run) from being misread as an invalid
/// formatter, while a hanging executable is still bounded. One save probes at
/// most nine fields with four probes running at once, so the worst case is
/// three rounds (15 seconds); normal probes finish in milliseconds.
const PROBE_BUDGET: Duration = Duration::from_secs(5);
/// Upper bound for captured stdout+stderr per probe (a help page is much smaller).
const PROBE_OUTPUT_LIMIT: usize = 64 * 1024;

/// Case-insensitive marker that identifies the expected formatter in the
/// output of its version/help command. `None` means the command is not one of
/// the supported system tools. Derived from the single `SYSTEM_TOOLS` table.
pub fn formatter_probe_marker(command: &str) -> Option<&'static str> {
    probe_marker(command)
}

/// True when `program` identifies itself as `command` within the probe budget,
/// using an already-snapshotted [`PluginHostEnv`] for the probe child. Missing
/// or invalid executables, non-zero exits without a matching marker, and
/// timeouts all return `false`.
pub async fn verify_formatter_identity_with_env(
    command: &str,
    program: &Path,
    env: &PluginHostEnv,
) -> bool {
    let Some(marker) = formatter_probe_marker(command) else {
        return false;
    };
    let formatter_env = FormatterProcessEnv::from_plugin_env(env);
    let deadline = Instant::now() + PROBE_BUDGET;
    for args in PROBE_ARGS {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        if let Some(output) = probe_output(command, program, args, remaining, &formatter_env).await
        {
            let lower = String::from_utf8_lossy(&output).to_ascii_lowercase();
            if lower.contains(marker) {
                return true;
            }
        }
    }
    false
}

const PROBE_ARGS: &[&str] = &["--version", "--help", "-h"];

/// Compatibility wrapper for callers and tests that pass no environment: it
/// snapshots the current process environment once and probes with that
/// explicit snapshot. New callers that already hold a [`PluginHostEnv`] should
/// use [`verify_formatter_identity_with_env`] instead.
pub async fn verify_formatter_identity(command: &str, program: &Path) -> bool {
    verify_formatter_identity_with_env(command, program, &PluginHostEnv::from_process()).await
}

/// Run one probe attempt with the shared sandboxed formatter child environment
/// (PATH/HOME/SystemRoot snapshot, color/locale overrides and per-tool env).
/// The child is killed on timeout/drop.
async fn probe_output(
    command: &str,
    program: &Path,
    arg: &str,
    budget: Duration,
    formatter_env: &FormatterProcessEnv,
) -> Option<Vec<u8>> {
    let mut cmd = Command::new(program);
    cmd.arg(arg)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_formatter_env(
        &mut cmd,
        formatter_env,
        tool_env_for_command(command).iter().copied(),
    );
    // A freshly written probe script can be transiently busy while another
    // thread/process (or a fork in this multithreaded test/process tree) still
    // holds it open for writing: Linux returns ETXTBSY, which must not be
    // misread as "not the expected formatter". Retry only those transient
    // spawn errors briefly, matching the formatter execution path; missing or
    // non-executable files still fail immediately.
    let mut attempts = 0u8;
    let mut child = loop {
        match cmd.spawn() {
            Ok(child) => break child,
            Err(error)
                if attempts < 9
                    && matches!(
                        error.kind(),
                        std::io::ErrorKind::ExecutableFileBusy
                            | std::io::ErrorKind::Interrupted
                            | std::io::ErrorKind::WouldBlock
                    ) =>
            {
                attempts += 1;
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            Err(_) => return None,
        }
    };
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
