//! Subprocess probe for the remaining `ProjectDirs` fallback helper in SET-01.
//!
//! Every other SET-01..SET-03 check calls the explicit-directory library APIs
//! in-process. Only `helper_project_dirs_fallback` in `_isolated_env.rs` needs
//! process-global `HOME`/`XDG` state, so its parent test invokes it through
//! [`run_helper!`], which launches this test binary again with
//! `--exact <module>::<helper> --ignored` and `MIRADOR_TEST_ISOLATED=1`. The
//! marker keeps a bare `cargo test -- --ignored` from running the helper
//! against the real user configuration: `helper_path()` panics before any
//! file is touched.

use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// Env marker that must be present for an isolated helper to read its inputs.
const ISOLATED_ENV: &str = "MIRADOR_TEST_ISOLATED";

/// Maximum time one child helper may run before it is killed and the parent
/// fails with the captured output. Helpers only do local file and lock work;
/// 30 seconds means something is wedged rather than slow.
const HELPER_TIMEOUT: Duration = Duration::from_secs(30);

/// Poll interval for `Child::try_wait` while the helper runs.
const HELPER_POLL: Duration = Duration::from_millis(10);

/// Read a path handed to this isolated helper by its parent test.
///
/// Panics when the helper runs on its own (`cargo test -- --ignored`) so an
/// unset or stale environment never makes it fall back to the real user config.
pub(crate) fn helper_path(name: &str) -> PathBuf {
    assert!(
        std::env::var_os(ISOLATED_ENV).is_some(),
        "isolated helpers only run from their parent test (`cargo test --test unit_settings`); \
         do not run them with `--ignored`"
    );
    std::env::var_os(name)
        .map(PathBuf::from)
        .unwrap_or_else(|| panic!("isolated helper requires {name}"))
}

/// Run one isolated helper in a child copy of this test binary.
///
/// `full` is the helper's full libtest name (`<module>::<helper>`). Child
/// stdin is `/dev/null` (or `NUL`) and stdout/stderr are drained on separate
/// threads while the parent polls for exit, so verbose or blocked helpers
/// cannot fill a pipe and deadlock the parent. On timeout the child is killed
/// and the panic includes everything captured so far.
pub(crate) fn run_isolated_helper(mut command: Command, full: &str) -> Output {
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .unwrap_or_else(|error| panic!("spawn isolated helper {full}: {error}"));
    let stdout = child
        .stdout
        .take()
        .expect("isolated helper stdout is piped");
    let stderr = child
        .stderr
        .take()
        .expect("isolated helper stderr is piped");
    let stdout_reader = thread::spawn(move || read_pipe(stdout, "stdout"));
    let stderr_reader = thread::spawn(move || read_pipe(stderr, "stderr"));

    let deadline = Instant::now() + HELPER_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(HELPER_POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                fail_with_output(
                    full,
                    &format!("timed out after {}s", HELPER_TIMEOUT.as_secs()),
                    stdout_reader,
                    stderr_reader,
                );
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                fail_with_output(
                    full,
                    &format!("could not be waited on: {error}"),
                    stdout_reader,
                    stderr_reader,
                );
            }
        }
    };

    let stdout = join_reader(stdout_reader, "stdout");
    let stderr = join_reader(stderr_reader, "stderr");
    Output {
        status,
        stdout,
        stderr,
    }
}

/// True when libtest reports exactly one passing test and nothing failed.
///
/// The parent requires this line in the child's stdout in addition to a
/// successful exit status, so a helper filtered out by `--exact` or skipped
/// as ignored cannot masquerade as a pass.
pub(crate) fn reports_single_passing_test(stdout: &str) -> bool {
    stdout.lines().any(|line| {
        line.trim_start()
            .starts_with("test result: ok. 1 passed; 0 failed;")
    })
}

fn read_pipe(mut pipe: impl Read, label: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    if let Err(error) = pipe.read_to_end(&mut bytes) {
        panic!("read isolated helper {label}: {error}");
    }
    bytes
}

fn join_reader(reader: thread::JoinHandle<Vec<u8>>, label: &str) -> Vec<u8> {
    reader
        .join()
        .unwrap_or_else(|_| panic!("isolated helper {label} reader panicked"))
}

fn fail_with_output(
    full: &str,
    reason: &str,
    stdout_reader: thread::JoinHandle<Vec<u8>>,
    stderr_reader: thread::JoinHandle<Vec<u8>>,
) -> ! {
    let stdout = join_reader(stdout_reader, "stdout");
    let stderr = join_reader(stderr_reader, "stderr");
    panic!(
        "isolated helper {full} {reason}\n--- stdout ---\n{}\n--- stderr ---\n{}",
        String::from_utf8_lossy(&stdout),
        String::from_utf8_lossy(&stderr)
    );
}

/// Run one `#[ignore]` helper in an isolated child, then require exactly one
/// passing test and a zero exit status.
///
/// The first two arguments are the helper's module path and function name.
/// The module is explicit because the helper lives in the sibling
/// `_isolated_env.rs` module rather than next to its parent test, for example:
///
/// ```ignore
/// run_helper!(
///     "config::isolated_env",
///     "helper_project_dirs_fallback",
///     "MIRADOR_CONFIG_DIR" => "   ",
///     "HOME" => home.path(),
///     "XDG_CONFIG_HOME" => home.path().join("xdg"),
/// );
/// ```
///
/// The child gets `MIRADOR_TEST_ISOLATED=1` plus any `KEY => value` env pairs
/// and must print `test result: ok. 1 passed; 0 failed;` and exit successfully.
macro_rules! run_helper {
    ($module:literal, $name:literal $(, $key:literal => $value:expr)* $(,)?) => {{
        let full = concat!($module, "::", $name);
        let mut command =
            std::process::Command::new(std::env::current_exe().expect("test binary"));
        command.args(["--exact", full, "--ignored", "--nocapture"]);
        command.env("MIRADOR_TEST_ISOLATED", "1");
        $(command.env($key, $value);)*
        let output = $crate::config::probe::run_isolated_helper(command, full);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            output.status.success()
                && $crate::config::probe::reports_single_passing_test(&stdout),
            "isolated helper {full} must exit successfully with `test result: ok. 1 passed`\n--- stdout ---\n{stdout}\n--- stderr ---\n{stderr}"
        );
        output
    }};
}
pub(crate) use run_helper;
