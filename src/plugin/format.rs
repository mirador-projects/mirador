//! System formatter execution and user-facing failure classification.

use std::ffi::{OsStr, OsString};

use super::*;

/// Base budget for PATH-probed system formatters, matching the former client
/// formula: 8 seconds plus 2 seconds per 256 KiB of content, capped at 30.
const SYSTEM_FORMAT_BASE_MS: u64 = 8_000;
const SYSTEM_FORMAT_STEP_CHARS: usize = 256 * 1024;
const SYSTEM_FORMAT_STEP_MS: u64 = 2_000;
const SYSTEM_FORMAT_MAX_MS: u64 = 30_000;

/// Wall-clock budget for PATH-probed system formatters.
///
/// The former browser-side formula (`8s + 2s` per 256 KiB, capped at 30s) is
/// now enforced only by the server; the browser itself has no deadline and
/// relies on user cancellation. External manifests keep their configurable
/// `timeout_ms` instead of using this budget.
pub fn system_formatter_timeout_ms(content: &str) -> u64 {
    let steps = content.chars().count().div_ceil(SYSTEM_FORMAT_STEP_CHARS) as u64;
    (SYSTEM_FORMAT_BASE_MS + steps * SYSTEM_FORMAT_STEP_MS).min(SYSTEM_FORMAT_MAX_MS)
}

/// PATH/HOME/SystemRoot snapshot passed to system formatter children.
/// [`PluginHost::load_with_env`] and [`PluginHost::with_formatter_env`] fill
/// it from the explicit [`PluginHostEnv`]; a host composed without a snapshot
/// (`PluginHost::builtins`) passes no `PATH`/`HOME`/`SystemRoot` to children
/// and never reads the process environment.
#[derive(Debug, Clone, Default)]
pub(super) struct FormatterProcessEnv {
    path: Option<OsString>,
    home: Option<OsString>,
    #[cfg_attr(not(windows), allow(dead_code))]
    system_root: Option<OsString>,
}

impl FormatterProcessEnv {
    pub(super) fn from_plugin_env(env: &PluginHostEnv) -> Self {
        Self {
            path: env.path_value.clone(),
            home: env.home.clone(),
            system_root: env.system_root.clone(),
        }
    }
}

/// Configure the sandboxed environment for a formatter child process.
///
/// This is the single place that defines what a formatter child may see:
/// a cleared environment, the explicitly snapshotted `PATH`/`HOME`/
/// `SystemRoot` (never read from the process here), the fixed color/locale
/// overrides, and then the per-tool overrides from `tool_env`. System
/// formatter execution and identity probes both call this helper, so their
/// child environments cannot drift apart.
pub(super) fn apply_formatter_env<I, K, V>(
    command: &mut Command,
    formatter_env: &FormatterProcessEnv,
    tool_env: I,
) where
    I: IntoIterator<Item = (K, V)>,
    K: AsRef<OsStr>,
    V: AsRef<OsStr>,
{
    command.env_clear();
    if let Some(path) = &formatter_env.path {
        command.env("PATH", path);
    }
    if let Some(home) = &formatter_env.home {
        command.env("HOME", home);
    }
    #[cfg(windows)]
    if let Some(root) = &formatter_env.system_root {
        command.env("SystemRoot", root);
    }
    command
        .env("NO_COLOR", "1")
        .env("TERM", "dumb")
        .env("CLICOLOR", "0");
    for (key, value) in tool_env {
        command.env(key, value);
    }
}

/// A classified formatter failure. `kind` drives the client's language and
/// actions; `message` / `hint` are the user-facing copy. Raw stderr never
/// leaves this module.
#[derive(Debug, Clone, Serialize)]
pub struct FormatFailure {
    pub kind: &'static str,
    pub message: String,
    pub hint: String,
}

impl FormatFailure {
    fn new(kind: &'static str, message: impl Into<String>, hint: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            hint: hint.into(),
        }
    }

    fn busy() -> Self {
        Self::new(
            "busy",
            "当前有格式化任务正在进行。",
            "请等当前任务完成后再试。",
        )
    }

    fn timeout(timeout_ms: u64) -> Self {
        Self::new(
            "timeout",
            format!("格式化超时（{timeout_ms} ms）。"),
            "文件可能过大，或格式化器没有响应。",
        )
    }

    fn output_too_large(limit: usize) -> Self {
        Self::new(
            "output",
            format!(
                "格式化输出超过上限（{}）。",
                crate::limits::size_label(limit as u64)
            ),
            "可在设置页调高「格式化输出上限」。",
        )
    }

    fn invalid_output() -> Self {
        Self::new(
            "invalid",
            "格式化器返回了无法识别的内容。",
            "可在设置页更换格式化器。",
        )
    }

    fn unavailable() -> Self {
        Self::new(
            "unavailable",
            "格式化器无法启动。",
            "请在设置页确认工具路径可用，或更换其他格式化器。",
        )
    }

    fn unknown() -> Self {
        Self::new(
            "unknown",
            "格式化器没有返回结果。",
            "可在设置页检查工具配置。",
        )
    }

    /// Map tool stderr to a safe, general reason without echoing the raw text.
    fn from_stderr(stderr: &str) -> Self {
        let lower = stderr.to_ascii_lowercase();
        if lower.contains("let chains")
            || lower.contains("unsupported edition")
            || lower.contains("edition")
            || lower.contains("unsupported rust")
        {
            return Self::new(
                "incompatible",
                "当前格式化器的语言版本与这个文件不匹配。",
                "可在设置页选择兼容该语言版本的格式化器。",
            );
        }
        if lower.contains("host is not trusted")
            || lower.contains("network is unreachable")
            || lower.contains("schema catalog")
            || lower.contains("failed to fetch")
        {
            return Self::new(
                "offline",
                "格式化器尝试联网获取配置，已被阻止。",
                "请改用不需要联网的格式化器。",
            );
        }
        if lower.contains("error")
            || lower.contains("expected")
            || lower.contains("unexpected")
            || lower.contains("parse")
            || lower.contains("syntax")
        {
            return Self::new(
                "parse",
                "当前格式化器无法解析这个文件。",
                "文件可能使用了它暂不支持的语法或版本。",
            );
        }
        Self::unknown()
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_system_formatter(
    program: &Path,
    args: &[String],
    env: &[(String, String)],
    formatter_env: &FormatterProcessEnv,
    timeout_ms: u64,
    content: &str,
    output_limit: usize,
    cwd: &Path,
) -> Result<String, FormatFailure> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    apply_formatter_env(
        &mut command,
        formatter_env,
        env.iter()
            .map(|(key, value)| (key.as_str(), value.as_str())),
    );
    // A formatter executable can be transiently busy while another thread or
    // process still holds it open for writing (Linux returns ETXTBSY for a
    // freshly written script, for example). Retry only those transient spawn
    // errors briefly; missing tools and permission errors stay unavailable.
    let mut attempts = 0u8;
    let mut child = loop {
        match command.spawn() {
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
            Err(_) => return Err(FormatFailure::unavailable()),
        }
    };
    let stdin = child.stdin.take();
    let input = content.as_bytes().to_vec();
    let writer = async move {
        match stdin {
            Some(mut stdin) => {
                let result = stdin.write_all(&input).await;
                drop(stdin);
                result.is_ok()
            }
            None => true,
        }
    };
    let wait = child.wait_with_output();
    let (write_ok, waited) = match tokio::time::timeout(Duration::from_millis(timeout_ms), async {
        tokio::join!(writer, wait)
    })
    .await
    {
        Ok(pair) => pair,
        Err(_) => return Err(FormatFailure::timeout(timeout_ms)),
    };
    let output = waited.map_err(|_| FormatFailure::unknown())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(FormatFailure::from_stderr(&stderr));
    }
    if output.stdout.len() > output_limit {
        return Err(FormatFailure::output_too_large(output_limit));
    }
    if !write_ok && output.stdout.is_empty() {
        return Err(FormatFailure::invalid_output());
    }
    String::from_utf8(output.stdout).map_err(|_| FormatFailure::invalid_output())
}

pub async fn execute_format_provider(
    host: &PluginHost,
    provider: &FormatProvider,
    content: &str,
    filename: &str,
) -> Result<String, FormatFailure> {
    let FormatEngine::System {
        program,
        args,
        fallback_args,
        env,
        timeout_ms,
    } = &provider.engine
    else {
        return Err(FormatFailure::new(
            "unavailable",
            "该格式化器在浏览器中运行。",
            "请使用页面上的格式化操作。",
        ));
    };
    let gate = &host.format_gate;
    let _permit = gate
        .slots
        .try_acquire()
        .map_err(|_| FormatFailure::busy())?;
    let safe_name = Path::new(filename)
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("source.txt");
    let temp = tempfile::tempdir()
        .map_err(|_| FormatFailure::new("unknown", "无法准备格式化环境。", "请稍后重试。"))?;
    let default_env = FormatterProcessEnv::default();
    let formatter_env = host.formatter_env.as_ref().unwrap_or(&default_env);
    let timeout_ms = match timeout_ms {
        Some(value) => *value,
        None => system_formatter_timeout_ms(content),
    };
    let mut first_failure: Option<FormatFailure> = None;
    let mut attempts = 0usize;
    let total = 1 + fallback_args.len();
    for candidate in std::iter::once(args).chain(fallback_args.iter()) {
        attempts += 1;
        let resolved_args: Vec<String> = candidate
            .iter()
            .map(|arg| arg.replace("{filename}", safe_name))
            .collect();
        match run_system_formatter(
            program,
            &resolved_args,
            env,
            formatter_env,
            timeout_ms,
            content,
            gate.output_limit,
            temp.path(),
        )
        .await
        {
            Ok(formatted) => return Ok(formatted),
            Err(error) => {
                let retryable =
                    !matches!(error.kind, "timeout" | "output" | "busy" | "unavailable");
                if first_failure.is_none() {
                    first_failure = Some(error.clone());
                }
                if !retryable || attempts >= total {
                    break;
                }
            }
        }
    }
    Err(first_failure.unwrap_or_else(FormatFailure::unknown))
}
