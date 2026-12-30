use std::ffi::{OsStr, OsString};

use super::*;

pub(super) struct SystemToolSpec {
    pub(super) tool: &'static str,
    pub(super) command: &'static str,
    /// Case-insensitive marker expected in `--version`/`--help` output.
    pub(super) probe_marker: &'static str,
    pub(super) label: &'static str,
    pub(super) description: &'static str,
    pub(super) extensions: &'static [&'static str],
    pub(super) args: &'static [&'static str],
}

/// Allowlist of optional system formatters. They are only enabled when the
/// executable is present in PATH; nothing is bundled or downloaded. Order is
/// the fallback order within this layer, fastest/most preferred first.
pub(super) const SYSTEM_TOOLS: &[SystemToolSpec] = &[
    SystemToolSpec {
        tool: "biome",
        command: "biome",
        probe_marker: "biome",
        label: "Web/JSON/文档/配置 · Biome",
        description: "支持 JavaScript/TypeScript、CSS、Markdown、YAML、GraphQL 等格式。",
        extensions: &[
            "js", "mjs", "cjs", "jsx", "ts", "tsx", "css", "scss", "md", "markdown", "yaml", "yml",
            "graphql", "gql",
        ],
        args: &[
            "format",
            "--indent-style=space",
            "--indent-width=2",
            "--line-width=100",
            "--line-ending=lf",
            "--stdin-file-path",
            "{filename}",
        ],
    },
    SystemToolSpec {
        tool: "biome-json",
        command: "biome",
        probe_marker: "biome",
        label: "JSON · Biome",
        description: "JSON/JSONC 强制展开（.json/.jsonc）",
        extensions: &["json", "jsonc"],
        args: &[
            "format",
            "--indent-style=space",
            "--indent-width=2",
            "--line-width=100",
            "--line-ending=lf",
            "--expand=always",
            "--stdin-file-path",
            "{filename}",
        ],
    },
    SystemToolSpec {
        tool: "rustfmt",
        command: "rustfmt",
        probe_marker: "rustfmt",
        label: "Rust · rustfmt",
        description: "处理 Rust 源码（.rs）",
        extensions: &["rs"],
        args: &["--emit", "stdout", "--edition", "2024"],
    },
    SystemToolSpec {
        tool: "gofmt",
        command: "gofmt",
        probe_marker: "gofmt",
        label: "Go · gofmt",
        description: "处理 Go 源码（.go）",
        extensions: &["go"],
        args: &[],
    },
    SystemToolSpec {
        tool: "ruff",
        command: "ruff",
        probe_marker: "ruff",
        label: "Python · Ruff",
        description: "处理 Python 源码（.py）",
        extensions: &["py"],
        args: &["format", "--stdin-filename", "{filename}", "-"],
    },
    SystemToolSpec {
        tool: "clang-format",
        command: "clang-format",
        probe_marker: "clang-format",
        label: "C/C++/Java/C#/Proto · clang-format",
        description: "处理 C/C++/Java/C#/Proto 源码（.c/.h/.cc/.cpp/.cxx/.hpp/.hh/.java/.cs/.proto）",
        extensions: &[
            "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "java", "cs", "proto",
        ],
        args: &["--style=LLVM", "--assume-filename={filename}"],
    },
    SystemToolSpec {
        tool: "shfmt",
        command: "shfmt",
        probe_marker: "shfmt",
        label: "Shell · shfmt",
        description: "支持 Shell 脚本（.sh/.bash）；需本机安装 shfmt。",
        extensions: &["sh", "bash"],
        args: &[],
    },
    SystemToolSpec {
        tool: "fish_indent",
        command: "fish_indent",
        probe_marker: "fish_indent",
        label: "Fish · fish_indent",
        description: "支持 Fish 脚本（.fish）；需本机安装 fish_indent。",
        extensions: &["fish"],
        args: &[],
    },
    SystemToolSpec {
        tool: "stylua",
        command: "stylua",
        probe_marker: "stylua",
        label: "Lua · StyLua",
        description: "处理 Lua 源码（.lua）",
        extensions: &["lua"],
        args: &["-"],
    },
    SystemToolSpec {
        tool: "tombi",
        command: "tombi",
        probe_marker: "tombi",
        label: "TOML · Tombi",
        description: "处理 TOML 配置（.toml）",
        extensions: &["toml"],
        args: &["format", "-"],
    },
];

/// Look up the allowlist entry for a formatter command (the first spec wins).
/// `SYSTEM_TOOLS` is the single source for commands, probe markers and
/// tool-specific child environment rules.
pub(super) fn system_tool_spec(command: &str) -> Option<&'static SystemToolSpec> {
    SYSTEM_TOOLS.iter().find(|spec| spec.command == command)
}

/// Case-insensitive marker that identifies `command` in a probe output.
pub(super) fn probe_marker(command: &str) -> Option<&'static str> {
    system_tool_spec(command).map(|spec| spec.probe_marker)
}

/// Tool-specific environment overrides for one formatter command.
pub(super) fn tool_env_for_command(command: &str) -> &'static [(&'static str, &'static str)] {
    system_tool_spec(command).map_or(&[], |spec| tool_env(spec.tool))
}

/// Tool-specific environment overrides for the sandboxed formatter process.
/// `env_clear()` removes inherited proxies/credentials; these only add what is
/// needed to keep the tool offline.
pub(super) fn tool_env(tool: &str) -> &'static [(&'static str, &'static str)] {
    match tool {
        "tombi" => &[("TOMBI_OFFLINE", "true")],
        _ => &[],
    }
}

/// Fallback argument sets tried in order after the primary args. rustfmt's
/// `--edition` must match the source's language version: 2024 covers current
/// Cargo projects and older projects fall back to 2021 when parsing fails.
pub(super) fn tool_fallback_args(tool: &str) -> &'static [&'static [&'static str]] {
    match tool {
        "rustfmt" => &[&["--emit", "stdout", "--edition", "2021"]],
        _ => &[],
    }
}

pub fn is_supported_system_tool(command: &str) -> bool {
    system_tool_spec(command).is_some()
}

pub(super) struct SystemToolProvider {
    pub(super) id: &'static str,
    pub(super) label: &'static str,
    pub(super) extensions: Vec<String>,
    pub(super) args: Vec<String>,
    pub(super) fallback_args: Vec<Vec<String>>,
    pub(super) env: Vec<(String, String)>,
}

/// One configurable plugin per external binary. The same executable can back
/// multiple providers (Biome covers web/docs/config and a JSON expansion mode).
pub(super) struct SystemToolPlugin {
    pub(super) command: &'static str,
    pub(super) description: String,
    pub(super) providers: Vec<SystemToolProvider>,
    pub(super) program: Option<PathBuf>,
}

impl Plugin for SystemToolPlugin {
    fn descriptor(&self) -> PluginDescriptor {
        descriptor(
            &format!("format-system-{}", self.command),
            &format!("系统工具 · {}", self.command),
            PluginKind::External,
            &["core.fs"],
            &["format"],
            &self.description,
        )
    }

    fn check(&self, _ctx: &Context) -> Result<(), String> {
        match &self.program {
            Some(program) if program.is_file() => Ok(()),
            Some(program) => Err(format!("找不到可执行文件: {}", program.display())),
            None => Err(format!(
                "找不到可执行文件: {}（可在路径配置中指定）",
                self.command
            )),
        }
    }

    fn effective_path(&self) -> Option<PathBuf> {
        self.program.clone()
    }

    fn activate(&self, ctx: &mut Context) -> Result<Effect, String> {
        let program = self
            .program
            .clone()
            .ok_or_else(|| format!("找不到可执行文件: {}", self.command))?;
        let mut combined = Effect::empty();
        for provider in &self.providers {
            let format_provider = FormatProvider {
                id: format!("system-{}", provider.id),
                plugin_id: format!("format-system-{}", self.command),
                label: provider.label.to_string(),
                extensions: provider.extensions.clone(),
                file_names: Vec::new(),
                engine: FormatEngine::System {
                    program: program.clone(),
                    args: provider.args.clone(),
                    fallback_args: provider.fallback_args.clone(),
                    env: provider.env.clone(),
                    timeout_ms: 5000,
                },
                priority: 300,
            };
            combined.extend(ctx.register_format_provider(format_provider));
        }
        Ok(combined)
    }
}

#[derive(Debug, Deserialize)]
pub(super) struct ManifestFile {
    #[serde(default)]
    api_version: Option<u32>,
    id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    extensions: Vec<String>,
    #[serde(default)]
    file_names: Vec<String>,
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    timeout_ms: Option<u64>,
}

pub(super) struct ManifestPlugin {
    descriptor: PluginDescriptor,
    id: String,
    extensions: Vec<String>,
    file_names: Vec<String>,
    manifest_dir: PathBuf,
    command: String,
    args: Vec<String>,
    timeout_ms: u64,
    path_dirs: Vec<PathBuf>,
}

impl Plugin for ManifestPlugin {
    fn descriptor(&self) -> PluginDescriptor {
        self.descriptor.clone()
    }

    fn check(&self, _ctx: &Context) -> Result<(), String> {
        if resolve_manifest_program_in(&self.manifest_dir, &self.command, &self.path_dirs).is_some()
        {
            Ok(())
        } else {
            Err(format!("找不到插件命令: {}", self.command))
        }
    }

    fn activate(&self, ctx: &mut Context) -> Result<Effect, String> {
        let program =
            resolve_manifest_program_in(&self.manifest_dir, &self.command, &self.path_dirs)
                .ok_or_else(|| format!("找不到插件命令: {}", self.command))?;
        let provider = FormatProvider {
            id: format!("plugin-{}", self.id),
            plugin_id: self.descriptor.id.clone(),
            label: self.descriptor.name.clone(),
            extensions: self.extensions.clone(),
            file_names: self.file_names.clone(),
            engine: FormatEngine::System {
                program,
                args: self.args.clone(),
                fallback_args: Vec::new(),
                env: Vec::new(),
                timeout_ms: self.timeout_ms,
            },
            priority: 100,
        };
        Ok(ctx.register_format_provider(provider))
    }
}

/// Explicit environment for plugin discovery and formatter execution.
///
/// Production snapshots the process environment once at startup with
/// [`PluginHostEnv::from_process`] or [`PluginHostEnv::for_config_dir`]. Tests
/// can build an isolated environment from [`PluginHostEnv::default`] plus the
/// `with_*` builders. Fields are public so callers can also construct or
/// adjust a snapshot directly.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PluginHostEnv {
    /// Directory holding the shared `plugins.toml` and `plugins/` manifests.
    pub config_dir: Option<PathBuf>,
    /// Directories searched for system tool and manifest executables.
    pub path_dirs: Vec<PathBuf>,
    /// Raw `PATH` value passed to formatter children.
    pub path_value: Option<OsString>,
    /// `HOME` value passed to formatter children.
    pub home: Option<OsString>,
    /// Windows `SystemRoot` value passed to formatter children.
    pub system_root: Option<OsString>,
    /// Executable-adjacent `plugins/` directory.
    pub exe_plugin_dir: Option<PathBuf>,
}

impl PluginHostEnv {
    /// Snapshot the current process environment: config directory resolution
    /// (`MIRADOR_CONFIG_DIR` or user project dirs), `PATH`, `HOME`,
    /// `SystemRoot` and the executable-adjacent `plugins/` directory.
    pub fn from_process() -> Self {
        Self {
            config_dir: crate::config_dir::config_dir(),
            ..Self::from_process_without_config()
        }
    }

    /// Use `dir` as the config directory and snapshot the remaining process
    /// values (`PATH`, `HOME`, `SystemRoot`, executable-adjacent `plugins/`).
    pub fn for_config_dir(dir: &Path) -> Self {
        Self {
            config_dir: Some(dir.to_path_buf()),
            ..Self::from_process_without_config()
        }
    }

    fn from_process_without_config() -> Self {
        let path_value = std::env::var_os("PATH");
        Self {
            config_dir: None,
            path_dirs: split_path_value(path_value.as_deref()),
            path_value,
            home: std::env::var_os("HOME"),
            system_root: std::env::var_os("SystemRoot"),
            exe_plugin_dir: exe_plugin_dir_from_process(),
        }
    }

    /// Set the config directory used for `plugins.toml` and `plugins/`.
    pub fn with_config_dir(mut self, dir: impl AsRef<Path>) -> Self {
        self.config_dir = Some(dir.as_ref().to_path_buf());
        self
    }

    /// Set the `PATH` lookup directories and the raw `PATH` value passed to
    /// formatter children. Panics when the directories cannot be joined into
    /// one `PATH` value (for example an entry containing the separator).
    pub fn with_path_dirs<I, P>(mut self, dirs: I) -> Self
    where
        I: IntoIterator<Item = P>,
        P: AsRef<Path>,
    {
        let dirs: Vec<PathBuf> = dirs
            .into_iter()
            .map(|dir| dir.as_ref().to_path_buf())
            .collect();
        let value = std::env::join_paths(&dirs)
            .unwrap_or_else(|error| panic!("无法构造 PATH 环境值: {error}"));
        self.path_value = Some(value);
        self.path_dirs = dirs;
        self
    }

    /// Set the raw `PATH` value and derive the lookup directories from it.
    pub fn with_path_value(mut self, value: impl AsRef<OsStr>) -> Self {
        let value = value.as_ref().to_os_string();
        self.path_dirs = split_path_value(Some(&value));
        self.path_value = Some(value);
        self
    }

    /// Set the `HOME` value passed to formatter children.
    pub fn with_home(mut self, home: impl AsRef<OsStr>) -> Self {
        self.home = Some(home.as_ref().to_os_string());
        self
    }

    /// Set the Windows `SystemRoot` value passed to formatter children.
    pub fn with_system_root(mut self, root: impl AsRef<OsStr>) -> Self {
        self.system_root = Some(root.as_ref().to_os_string());
        self
    }

    /// Set the executable-adjacent `plugins/` directory.
    pub fn with_exe_plugin_dir(mut self, dir: impl AsRef<Path>) -> Self {
        self.exe_plugin_dir = Some(dir.as_ref().to_path_buf());
        self
    }

    /// Do not discover manifests next to the executable.
    pub fn without_exe_plugin_dir(mut self) -> Self {
        self.exe_plugin_dir = None;
        self
    }
}

/// Split a raw `PATH` value into its entries. A missing value yields no
/// entries, matching `std::env::split_paths` on an unset variable.
pub(super) fn split_path_value(value: Option<&OsStr>) -> Vec<PathBuf> {
    value
        .map(|value| std::env::split_paths(value).collect())
        .unwrap_or_default()
}

pub(super) fn executable_path(path: &Path) -> Option<PathBuf> {
    let check = |candidate: &Path| -> bool {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            candidate.is_file()
                && std::fs::metadata(candidate)
                    .map(|meta| meta.permissions().mode() & 0o111 != 0)
                    .unwrap_or(false)
        }
        #[cfg(not(unix))]
        {
            candidate.is_file()
        }
    };
    if check(path) {
        return Some(path.to_path_buf());
    }
    #[cfg(windows)]
    if path.extension().is_none() {
        let exe = path.with_extension("exe");
        if check(&exe) {
            return Some(exe);
        }
    }
    None
}

/// Resolve `program` against explicit lookup directories. An absolute or
/// multi-component path is checked as-is instead of searched.
pub(super) fn resolve_program_in(program: &str, path_dirs: &[PathBuf]) -> Option<PathBuf> {
    let candidate = Path::new(program);
    if candidate.is_absolute() || candidate.components().count() > 1 {
        return executable_path(candidate);
    }
    for dir in path_dirs {
        if let Some(path) = executable_path(&dir.join(program)) {
            return Some(path);
        }
    }
    None
}

/// Manifest commands may name a path relative to the manifest's own directory;
/// otherwise a bare name falls back to the explicit `PATH` directories.
pub(super) fn resolve_manifest_program_in(
    manifest_dir: &Path,
    command: &str,
    path_dirs: &[PathBuf],
) -> Option<PathBuf> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = Path::new(trimmed);
    if candidate.is_absolute() {
        return executable_path(candidate);
    }
    if let Some(path) = executable_path(&manifest_dir.join(candidate)) {
        return Some(path);
    }
    if candidate.components().count() > 1 {
        return None;
    }
    resolve_program_in(trimmed, path_dirs)
}

/// Executable-adjacent `plugins/` directory captured from `current_exe`.
pub(super) fn exe_plugin_dir_from_process() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.parent().map(|parent| parent.join("plugins"))
}

/// Plugin manifest directories for explicit environment values, in discovery
/// order: executable-adjacent `plugins/` first, then `<config>/plugins/`,
/// deduplicated while preserving order.
pub(super) fn plugin_dirs_from(
    exe_plugin_dir: Option<&Path>,
    config_dir: Option<&Path>,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = exe_plugin_dir {
        dirs.push(dir.to_path_buf());
    }
    if let Some(config) = config_dir {
        dirs.push(config.join("plugins"));
    }
    let mut seen = BTreeSet::new();
    dirs.retain(|dir| seen.insert(dir.clone()));
    dirs
}

pub(super) fn load_manifest_plugins(
    dirs: &[PathBuf],
    path_dirs: &[PathBuf],
) -> (Vec<Box<dyn Plugin>>, Vec<String>) {
    let mut plugins = Vec::new();
    let mut diagnostics = Vec::new();
    let mut seen_ids = BTreeSet::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("toml"))
            })
            .collect();
        files.sort();
        for path in files {
            let source = match std::fs::read_to_string(&path) {
                Ok(text) => text,
                Err(error) => {
                    diagnostics.push(format!("插件清单 {} 无法读取: {error}", path.display()));
                    continue;
                }
            };
            let manifest: ManifestFile = match toml::from_str(&source) {
                Ok(manifest) => manifest,
                Err(error) => {
                    diagnostics.push(format!("插件清单 {} 解析失败: {error}", path.display()));
                    continue;
                }
            };
            let version = manifest.api_version.unwrap_or(PLUGIN_API_VERSION);
            if version != PLUGIN_API_VERSION {
                diagnostics.push(format!(
                    "插件 {} 的 api_version={} 不受支持（当前 {}）",
                    manifest.id, version, PLUGIN_API_VERSION
                ));
                continue;
            }
            let id = manifest.id.trim();
            if id.is_empty()
                || !id
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
            {
                diagnostics.push(format!(
                    "插件清单 {} 的 id 非法: {:?}",
                    path.display(),
                    manifest.id
                ));
                continue;
            }
            if !seen_ids.insert(id.to_string()) {
                diagnostics.push(format!("插件 id 重复，已忽略 {}", id));
                continue;
            }
            let extensions: Vec<String> = manifest
                .extensions
                .iter()
                .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|ext| !ext.is_empty())
                .collect();
            let file_names: Vec<String> = manifest
                .file_names
                .iter()
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
                .collect();
            if extensions.is_empty() && file_names.is_empty() {
                diagnostics.push(format!("插件 {} 未声明 extensions 或 file_names", id));
                continue;
            }
            let timeout_ms = manifest.timeout_ms.unwrap_or(5000).clamp(100, 60_000);
            let name = manifest.name.unwrap_or_else(|| id.to_string());
            let description = manifest
                .description
                .unwrap_or_else(|| "外部格式化插件".to_string());
            let plugin_id = format!("plugin.{id}");
            let descriptor = descriptor(
                &plugin_id,
                &name,
                PluginKind::External,
                &["core.fs"],
                &["format"],
                &description,
            );
            let manifest_dir = path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("."));
            plugins.push(Box::new(ManifestPlugin {
                descriptor,
                id: id.to_string(),
                extensions,
                file_names,
                manifest_dir,
                command: manifest.command,
                args: manifest.args,
                timeout_ms,
                path_dirs: path_dirs.to_vec(),
            }) as Box<dyn Plugin>);
        }
    }
    (plugins, diagnostics)
}
