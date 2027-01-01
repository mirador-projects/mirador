//! Save-time identity checks for formatter executables chosen in global
//! settings. Every non-empty formatter field is checked: uploads are probed
//! from a temporary executable, existing server paths are probed in place, and
//! missing paths keep the historical "save now, report missing at runtime"
//! behaviour. All failures are collected so the confirmation dialog can list
//! every broken field at once.

use std::collections::BTreeMap;

use crate::domain::plugin::discovery::PluginHostEnv;
use crate::domain::plugin::identity::verify_formatter_identity_with_env;
use crate::domain::settings::fields::FieldId;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

const FORMATTER_PROBE_CONCURRENCY: usize = 4;

enum ProbeLocation {
    /// Uploaded bytes written to a temporary executable; removed on drop.
    Temp(tempfile::TempPath),
    /// Existing server-side path (probed in place).
    Path(PathBuf),
    /// The temporary probe file could not be written; reported as an invalid upload.
    Invalid,
}

pub(crate) struct FormatterTarget {
    pub(crate) command: String,
    pub(crate) tool: String,
    pub(crate) field: FieldId,
    location: ProbeLocation,
}

pub(crate) struct FormatterIssue {
    pub(crate) field: FieldId,
    pub(crate) message: String,
}

/// Progress event for one save: number of formatter fields finished / total.
#[derive(Clone, Copy)]
pub(crate) struct FormatterProgress {
    pub(crate) done: usize,
    pub(crate) total: usize,
}

impl FormatterIssue {
    pub(crate) fn summary(issues: &[FormatterIssue]) -> String {
        format!("有 {} 个格式化器未通过校验。", issues.len())
    }
}

/// Build the validation list from the submitted form values. Uploads always
/// take part; server paths are checked only when the target is an existing
/// file (missing paths keep the old save-time semantics). The order follows
/// `formatter_tool_commands()` so errors and progress are deterministic.
pub(crate) fn collect_formatter_targets(
    base_dir: &Path,
    formatter_paths: &BTreeMap<String, String>,
    uploads: &BTreeMap<String, Vec<u8>>,
) -> Vec<FormatterTarget> {
    let mut targets = Vec::new();
    for (command, label) in crate::domain::plugin::host::PluginHost::formatter_tool_commands() {
        let tool = label.rsplit(" · ").next().unwrap_or(label).to_string();
        let field = FieldId::FormatterPath(command.to_string());
        if let Some(bytes) = uploads.get(command) {
            let location = match write_probe_executable(base_dir, command, bytes) {
                Ok(path) => ProbeLocation::Temp(path),
                Err(_) => ProbeLocation::Invalid,
            };
            targets.push(FormatterTarget {
                command: command.to_string(),
                tool,
                field,
                location,
            });
        } else if let Some(raw) = formatter_paths.get(command) {
            let path = PathBuf::from(raw.trim());
            if path.is_file() {
                targets.push(FormatterTarget {
                    command: command.to_string(),
                    tool,
                    field,
                    location: ProbeLocation::Path(path),
                });
            }
        }
    }
    targets
}

/// Validate all targets with a bounded worker pool (at most four probes at a
/// time) and report progress as each finishes. Issues keep target order.
pub(crate) async fn validate_formatter_targets<F>(
    targets: Vec<FormatterTarget>,
    on_progress: F,
) -> Vec<FormatterIssue>
where
    F: Fn(FormatterProgress) + Send + Sync,
{
    let total = targets.len();
    if total == 0 {
        return Vec::new();
    }
    on_progress(FormatterProgress { done: 0, total });
    let semaphore = Arc::new(Semaphore::new(FORMATTER_PROBE_CONCURRENCY));
    // Snapshot the environment once per validation batch and share it with
    // every probe, instead of each identity probe reading the process
    // environment on its own.
    let probe_env = Arc::new(PluginHostEnv::from_process());
    let mut set = JoinSet::new();
    for (index, target) in targets.into_iter().enumerate() {
        let permit = semaphore.clone();
        let probe_env = probe_env.clone();
        set.spawn(async move {
            let _permit = permit.acquire_owned().await;
            (index, validate_one(&target, &probe_env).await)
        });
    }
    let mut issues: Vec<Option<FormatterIssue>> = (0..total).map(|_| None).collect();
    let mut done = 0usize;
    while let Some(result) = set.join_next().await {
        done += 1;
        if let Ok((index, issue)) = result
            && let Some(issue) = issue
            && let Some(slot) = issues.get_mut(index)
        {
            *slot = Some(issue);
        }
        on_progress(FormatterProgress { done, total });
    }
    issues.into_iter().flatten().collect()
}

async fn validate_one(
    target: &FormatterTarget,
    probe_env: &PluginHostEnv,
) -> Option<FormatterIssue> {
    let uploaded = matches!(
        target.location,
        ProbeLocation::Temp(_) | ProbeLocation::Invalid
    );
    let valid = match &target.location {
        ProbeLocation::Temp(path) => {
            verify_formatter_identity_with_env(&target.command, path, probe_env).await
        }
        ProbeLocation::Path(path) => {
            verify_formatter_identity_with_env(&target.command, path, probe_env).await
        }
        ProbeLocation::Invalid => false,
    };
    if valid {
        return None;
    }
    let message = if uploaded {
        format!(
            "上传的文件不是 {} 格式化器，请选择对应的可执行文件。",
            target.tool
        )
    } else {
        format!("这个路径不是 {} 格式化器，请查看后重填。", target.tool)
    };
    Some(FormatterIssue {
        field: target.field.clone(),
        message,
    })
}

/// Write uploaded bytes to a temporary executable beside the config directory
/// (so probes do not depend on `/tmp` being executable). `TempPath` removes the
/// file on drop, including validation failures.
fn write_probe_executable(
    base_dir: &Path,
    command: &str,
    bytes: &[u8],
) -> Result<tempfile::TempPath, String> {
    let suffix = if cfg!(windows) { ".exe" } else { "" };
    let mut file = tempfile::Builder::new()
        .prefix(&format!(".mirador-probe-{command}-"))
        .suffix(suffix)
        .tempfile_in(base_dir)
        .map_err(|error| error.to_string())?;
    file.write_all(bytes).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(file.path(), std::fs::Permissions::from_mode(0o755))
            .map_err(|error| error.to_string())?;
    }
    Ok(file.into_temp_path())
}
