use std::sync::Arc;
use std::time::{Duration, Instant};

use clap::Parser;
use mirador::fsutil::{self, LockMode};
use mirador::{cli, instance, instances_cli, server, settings};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let root = cli::RootCli::parse();
    let (run_name, run_from, mut cli) = match root.command {
        Some(cli::Commands::Run {
            name,
            from,
            options,
        }) => (name, from, *options),
        Some(cli::Commands::SettingsLink { name, global, host }) => {
            settings_link_cli(&name, global, &host)?;
            return Ok(());
        }
        Some(cli::Commands::SettingsServeGlobal { ready_file, host }) => {
            settings_serve_global_cli(ready_file, host).await?;
            return Ok(());
        }
        Some(cli::Commands::SettingsServe {
            unit,
            ready_file,
            host,
        }) => {
            let base =
                settings::prepare_config_dir().ok_or_else(|| anyhow::anyhow!("配置目录不可用"))?;
            let result = server::run_settings_process(base, unit, ready_file.clone(), host).await;
            if let Err(error) = result {
                write_ready_error(&ready_file, &error);
                return Err(error);
            }
            return Ok(());
        }
        Some(cli::Commands::Instances { json }) => {
            print_instances_cli(json)?;
            return Ok(());
        }
        None => anyhow::bail!("请使用 mirador run <名字> 启动运行单元"),
    };
    let raw_args: Vec<String> = std::env::args().collect();
    let explicit = settings::explicit_flags(&raw_args);
    let base_dir =
        settings::prepare_config_dir().ok_or_else(|| anyhow::anyhow!("配置目录不可用"))?;
    let location = instance::location_for_run_unit(&base_dir, &run_name)?;
    let from = run_from.as_deref();
    if from.is_some() && location.config_dir.exists() {
        anyhow::bail!(
            "运行单元已存在：{}，不能从其他运行单元创建新的同名运行单元",
            location.display_name()
        );
    }
    let _unit_lock = match instance::RunUnitLock::acquire(&location) {
        Ok(lock) => lock,
        Err(error) => {
            if report_running_run_unit(&base_dir, &location, &run_name) {
                return Ok(());
            }
            return Err(error);
        }
    };
    if let Some(from) = from {
        let source = instance::location_for_run_unit(&base_dir, from)?;
        let source_settings = source.settings_path();
        if !source_settings.is_file() {
            anyhow::bail!("找不到运行单元：{from}");
        }
        let text = std::fs::read_to_string(&source_settings)?;
        let text = copy_tls_for_run_unit(&source, &location, text)?;
        if let Some(parent) = location.settings_path().parent() {
            std::fs::create_dir_all(parent)?;
        }
        fsutil::write_atomic(
            &location.settings_path(),
            text.as_bytes(),
            fsutil::WriteMode::Private,
            fsutil::AtomicFallback::Memory,
        )?;
    }
    let stored = settings::load_stored_checked(&location.settings_path())?;
    settings::apply_stored(&mut cli, &stored, &explicit);
    if report_running_run_unit(&base_dir, &location, &run_name) {
        return Ok(());
    }
    if cli.port == 0 {
        anyhow::bail!(mirador::cli::RUN_PORT_RANGE_MESSAGE);
    }
    let roots = settings::resolve_run_roots(&cli, &stored, &explicit)?;
    let max_preview = cli.max_preview_bytes()?;
    let export_max_bytes = cli.export_max_bytes_value()?;
    let limits = cli.limits()?;
    let tls = match cli.tls_files()? {
        None => None,
        Some((cert, key)) => Some(server::load_tls(cert, key)?),
    };
    let output_host = mirador::net_addr::resolve_output_host(&cli.host)?;
    let mut effective = settings::EffectiveSettings::from_cli_roots(&cli, roots.clone());
    effective.plugins = stored.plugins.clone();
    settings::save_stored_to(&location.settings_path(), &effective.to_stored())?;

    instance::cleanup_stale_runtime(&base_dir);
    let code = instance::generate_code(&base_dir);
    let instance_lock = instance::InstanceLock::acquire_code(&base_dir, &code)?;
    let runtime_context = Arc::new(instance::RuntimeContext::new(
        base_dir.clone(),
        roots.clone(),
        code,
        instance_lock.path().to_path_buf(),
        location,
    ));

    let outcome = server::run(
        cli.clone(),
        roots,
        max_preview,
        export_max_bytes,
        limits,
        tls,
        output_host,
        effective,
        runtime_context.clone(),
    )
    .await?;
    drop(instance_lock);
    if let server::RunOutcome::Restart { profile } = outcome {
        let target = profile
            .or_else(|| Some(runtime_context.unit_name()))
            .ok_or_else(|| anyhow::anyhow!("重启缺少目标运行单元"))?;
        restart_process(&target)?;
    }
    Ok(())
}

fn report_running_run_unit(
    base_dir: &std::path::Path,
    location: &instance::InstanceLocation,
    name: &str,
) -> bool {
    let config_dir = location.config_dir.to_string_lossy().to_string();
    if let Some(existing) = instance::list_live_instances(base_dir)
        .into_iter()
        .find(|record| record.config_dir.as_deref() == Some(config_dir.as_str()))
    {
        println!("运行单元 {name} 已在运行：主地址 {}", existing.main_origin);
        return true;
    }
    false
}

/// Copy managed TLS files referenced by a `--from` source into the new run
/// unit's `tls/` directory and rewrite their absolute paths in the settings.
fn copy_tls_for_run_unit(
    source: &instance::InstanceLocation,
    target: &instance::InstanceLocation,
    text: String,
) -> anyhow::Result<String> {
    let Ok(mut table) = toml::from_str::<toml::Table>(&text) else {
        return Ok(text);
    };
    let source_tls = source.tls_dir();
    let target_tls = target.tls_dir();
    let mut changed = false;
    for key in ["tls_cert", "tls_key"] {
        let Some(path) = table.get(key).and_then(toml::Value::as_str) else {
            continue;
        };
        let path = std::path::Path::new(path);
        if !path.starts_with(&source_tls) {
            continue;
        }
        let Some(name) = path.file_name() else {
            continue;
        };
        std::fs::create_dir_all(&target_tls)?;
        let target_file = target_tls.join(name);
        std::fs::copy(path, &target_file)?;
        table.insert(
            key.to_string(),
            toml::Value::String(target_file.to_string_lossy().to_string()),
        );
        changed = true;
    }
    if changed {
        Ok(toml::to_string(&table)?)
    } else {
        Ok(text)
    }
}

/// Which settings process `settings-link` launches: the run unit's own page
/// (addressed by its live runtime code) or the shared global page.
#[derive(Clone, Copy)]
enum SettingsLinkScope<'a> {
    RunUnit(&'a str),
    Global,
}

impl SettingsLinkScope<'_> {
    /// User-facing product name embedded in launcher messages.
    fn label(self) -> &'static str {
        match self {
            Self::RunUnit(_) => "设置页",
            Self::Global => "全局设置页",
        }
    }

    /// Stable settings-process key plus any legacy per-launch key to stop.
    fn resolve(self, base: &std::path::Path) -> anyhow::Result<(String, Vec<String>)> {
        match self {
            Self::RunUnit(target) => {
                let location = instance::location_for_run_unit(base, target)?;
                if !location.settings_path().is_file() {
                    anyhow::bail!("找不到运行单元 {target}；可先运行 mirador run {target} 创建");
                }
                let key = instance::settings_unit_key(target);
                let mut stale = vec![key.clone()];
                // A settings process from the old per-launch scope may still be
                // running for a live unit; stop it before replacing the link.
                if let Some(record) = instance::find_live_run_unit(base, target)
                    && record.code != key
                {
                    stale.push(record.code);
                }
                Ok((key, stale))
            }
            Self::Global => {
                let key = server::GLOBAL_SETTINGS_CODE.to_string();
                Ok((key.clone(), vec![key]))
            }
        }
    }

    /// Hidden internal subcommand and its arguments for this scope. Run-unit
    /// serving takes the runtime code; the global process takes only the ready
    /// file (appended by the launcher).
    fn configure(self, command: &mut std::process::Command, host: &str) {
        match self {
            Self::RunUnit(_) => {
                let Self::RunUnit(target) = self else {
                    unreachable!();
                };
                command.arg("__settings-serve").arg(target);
            }
            Self::Global => {
                command.arg("__settings-serve-global");
            }
        }
        command.arg("--host").arg(host);
    }
}

/// Launch the selected settings process and print its ready link. Both scopes
/// share the config-dir lookup, stale-process stop, ready-file polling,
/// `ERROR:` protocol, five-second deadline and cleanup; only the internal
/// subcommand and the ``{}`` product label in messages differ.
fn settings_link_command(scope: SettingsLinkScope<'_>, host: &str) -> anyhow::Result<()> {
    let base = settings::prepare_config_dir().ok_or_else(|| anyhow::anyhow!("配置目录不可用"))?;
    let (key, stale_keys) = scope.resolve(&base)?;
    mirador::net_addr::resolve_output_host(host)
        .map_err(|error| anyhow::anyhow!("无法生成设置页链接：{error}"))?;
    for stale in &stale_keys {
        stop_existing_settings_process(&base, stale)?;
    }
    let ready_file = instance::settings_ready_path(&base, &key);
    let _ = std::fs::remove_file(&ready_file);
    let exe = std::env::current_exe()
        .map_err(|error| anyhow::anyhow!("无法找到当前可执行文件: {error}"))?;
    let mut command = std::process::Command::new(exe);
    scope.configure(&mut command, host);
    command
        .arg("--ready-file")
        .arg(&ready_file)
        .env("MIRADOR_CONFIG_DIR", &base)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|error| anyhow::anyhow!("无法启动{}进程: {error}", scope.label()))?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Ok(text) = std::fs::read_to_string(&ready_file) {
            let _ = std::fs::remove_file(&ready_file);
            if let Some(message) = text.strip_prefix("ERROR:") {
                anyhow::bail!("无法启动{}：{message}", scope.label());
            }
            print!("{text}");
            if !mirador::net_addr::is_loopback_host(host) {
                eprintln!(
                    "warning: settings page is reachable from the network over plain HTTP; anyone with the link can change settings; use --host 127.0.0.1 for local-only access"
                );
            }
            return Ok(());
        }
        if let Ok(Some(status)) = child.try_wait() {
            anyhow::bail!("{}进程已退出（{status}）", scope.label());
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = std::fs::remove_file(&ready_file);
            anyhow::bail!("等待{}进程启动超时", scope.label());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn print_instances_cli(json: bool) -> anyhow::Result<()> {
    let base = settings::config_dir().ok_or_else(|| anyhow::anyhow!("配置目录不可用"))?;
    let records = instance::list_live_instances(&base);
    instances_cli::print_instances(&records, json)
}

fn settings_link_cli(name: &Option<String>, global: bool, host: &str) -> anyhow::Result<()> {
    let scope = if global {
        if name.is_some() {
            anyhow::bail!("settings-link --global 不接受运行单元名");
        }
        SettingsLinkScope::Global
    } else {
        let Some(name) = name.as_deref() else {
            anyhow::bail!("请提供运行单元名，或使用 --global");
        };
        SettingsLinkScope::RunUnit(name)
    };
    settings_link_command(scope, host)
}

async fn settings_serve_global_cli(
    ready_file: std::path::PathBuf,
    host: String,
) -> anyhow::Result<()> {
    let base = settings::prepare_config_dir().ok_or_else(|| anyhow::anyhow!("配置目录不可用"))?;
    if let Err(error) = server::run_global_settings_process(base, ready_file.clone(), host).await {
        write_ready_error(&ready_file, &error);
        return Err(error);
    }
    Ok(())
}

/// Publish a settings-process startup error through the same atomic/private
/// ready-file path used for successful links, so the launcher never reads a
/// partially written message.
fn write_ready_error(ready_file: &std::path::Path, error: &anyhow::Error) {
    let _ = fsutil::write_atomic(
        ready_file,
        format!("ERROR:{error}").as_bytes(),
        fsutil::WriteMode::Private,
        fsutil::AtomicFallback::Memory,
    );
    // A failed publish must not leave its atomic temp file behind. This
    // happens when the ready path is occupied by a directory: both the rename
    // and the fallback write fail while `write_atomic` keeps the temp for
    // retry. The settings-process runner already cleans up after a failed
    // ready write; the error path published from here must be just as clean.
    let _ = std::fs::remove_file(fsutil::atomic_temp_path(ready_file));
}

fn stop_existing_settings_process(base: &std::path::Path, code: &str) -> anyhow::Result<()> {
    let lock_path = instance::settings_process_lock_path(base, code);
    if let Some(parent) = lock_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let stop_path = instance::settings_stop_path(base, code);
    let _ = std::fs::remove_file(&stop_path);
    if !lock_path.exists() {
        return Ok(());
    }
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let free = match fsutil::open_lock(&lock_path) {
            Ok(file) => match fsutil::acquire_lock(&file, LockMode::Immediate) {
                Ok(()) => {
                    let _ = file.unlock();
                    true
                }
                Err(_) => false,
            },
            Err(_) => false,
        };
        if free {
            let _ = std::fs::remove_file(&stop_path);
            return Ok(());
        }
        let _ = std::fs::write(&stop_path, "");
        if Instant::now() >= deadline {
            anyhow::bail!("旧设置页进程未能及时退出");
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

fn restart_process(profile: &str) -> anyhow::Result<()> {
    let exe = std::env::current_exe()
        .map_err(|error| anyhow::anyhow!("无法找到当前可执行文件: {error}"))?;
    eprintln!("mirador: 设置已保存，正在重启服务…");
    let mut command = std::process::Command::new(exe);
    command.arg("run").arg(profile);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let error = command.exec();
        anyhow::bail!("重启失败: {error}");
    }
    #[cfg(not(unix))]
    {
        command
            .stdin(std::process::Stdio::inherit())
            .stdout(std::process::Stdio::inherit())
            .stderr(std::process::Stdio::inherit())
            .spawn()
            .map_err(|error| anyhow::anyhow!("无法启动新进程: {error}"))?;
        std::process::exit(0);
    }
}
