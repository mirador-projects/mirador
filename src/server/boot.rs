use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;

use crate::assets::{APP_CSS, APP_JS, HIGHLIGHT_CSS, MARKDOWN_CSS};
use crate::cli::Cli;
use crate::instance::{self, RuntimeContext};
use crate::limits::Limits;
use crate::plugin::{PluginHost, PluginHostEnv};
use crate::roots::RootSet;
use crate::settings::EffectiveSettings;

use super::addr::format_addr;
use super::connections::{self, ConnectionConfig, ConnectionCounter, PlainListener};
use super::tls::TlsListener;
use super::{
    AppState, RunOutcome, RunningState, RuntimeSettings, RuntimeSnapshot, app, format_size,
    random_nonce,
};

/// Bind the main listener. A conflicting port is a startup error; there is no
/// automatic port shifting.
async fn bind_main_listener(cli: &Cli) -> anyhow::Result<(tokio::net::TcpListener, u16)> {
    if cli.port == 0 {
        anyhow::bail!(crate::cli::RUN_PORT_RANGE_MESSAGE);
    }
    let addr = format_addr(&cli.host, cli.port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AddrInUse {
                anyhow::anyhow!("端口 {} 已被占用，请用 --port 换一个端口", cli.port)
            } else {
                anyhow::anyhow!("无法绑定 {addr}: {error}")
            }
        })?;
    let actual = listener
        .local_addr()
        .map(|addr| addr.port())
        .unwrap_or(cli.port);
    Ok((listener, actual))
}

#[allow(clippy::too_many_arguments)]
fn build_runtime(
    effective: EffectiveSettings,
    state: &AppState,
    port: u16,
    tls: bool,
    default_root: Option<String>,
    instance_ctx: &Arc<RuntimeContext>,
) -> RuntimeSettings {
    RuntimeSettings {
        snapshot: Arc::new(Mutex::new(RuntimeSnapshot {
            startup: effective.clone(),
            effective,
            running: RunningState {
                roots: state.roots.clone(),
                main_port: port,
            },
            listening_tls: tls,
            default_root,
        })),
        csrf: random_nonce(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance: instance_ctx.clone(),
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    }
}

#[allow(clippy::too_many_arguments)]
fn runtime_record(
    instance_ctx: &RuntimeContext,
    main_origin: String,
    port: u16,
    runtime: &RuntimeSettings,
    default_root: Option<String>,
) -> instance::RuntimeRecord {
    let effective_snapshot = {
        let snapshot = runtime.snapshot.lock().unwrap();
        snapshot.effective.clone()
    };
    instance::RuntimeRecord {
        code: instance_ctx.code.clone(),
        profile: Some(instance_ctx.unit_name()),
        pid: std::process::id(),
        started_unix: instance::now_unix(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        roots: instance_ctx.roots.clone(),
        config_id: Some(instance_ctx.config_id()),
        config_dir: Some(instance_ctx.config_dir().to_string_lossy().to_string()),
        settings_path: Some(instance_ctx.settings_path().to_string_lossy().to_string()),
        lock_path: instance_ctx.lock_path.to_string_lossy().to_string(),
        main_origin,
        main_port: port,
        settings_origin: String::new(),
        settings_port: None,
        effective: Some(effective_snapshot),
        default_root,
    }
}

/// Serve the main listener until a signal, restart request or listener failure,
/// then drain the remaining tasks.
#[allow(clippy::too_many_arguments)]
async fn serve_until_stop(
    app: Router,
    listener: tokio::net::TcpListener,
    tls: Option<tokio_rustls::TlsAcceptor>,
    connection_config: ConnectionConfig,
    restart_signal: Arc<tokio::sync::Notify>,
    instance_ctx: &RuntimeContext,
) -> anyhow::Result<(bool, Option<String>)> {
    let (shutdown_tx, _) = tokio::sync::broadcast::channel::<()>(1);
    let mut tasks = tokio::task::JoinSet::new();
    {
        let mut rx = shutdown_tx.subscribe();
        let acceptor = tls;
        tasks.spawn(async move {
            let shutdown = async move {
                let _ = rx.recv().await;
            };
            if let Some(acceptor) = acceptor {
                let counter = Arc::new(ConnectionCounter::new(connection_config.max_connections));
                let source = TlsListener::new(listener, acceptor, counter);
                connections::serve(source, app, connection_config, shutdown).await
            } else {
                let counter = Arc::new(ConnectionCounter::new(connection_config.max_connections));
                let source = PlainListener::new(listener, counter);
                connections::serve(source, app, connection_config, shutdown).await
            }
        });
    }
    let mut restart_requested = false;
    let mut restart_profile: Option<String> = None;
    let mut restart_watch = tokio::time::interval(Duration::from_millis(100));
    tokio::select! {
        _ = shutdown_signal() => {
            let _ = shutdown_tx.send(());
        }
        _ = restart_signal.notified() => {
            restart_requested = true;
            let _ = shutdown_tx.send(());
        }
        _ = async {
            loop {
                restart_watch.tick().await;
                if instance::restart_request_pending(&instance_ctx.base_dir, &instance_ctx.code) {
                    break;
                }
            }
        } => {
            restart_profile =
                instance::take_restart_request(&instance_ctx.base_dir, &instance_ctx.code)
                    .flatten();
            let _ = instance::update_runtime_settings_origin(
                &instance_ctx.base_dir,
                &instance_ctx.code,
                "",
                None,
            );
            restart_requested = true;
            let _ = shutdown_tx.send(());
        }
        result = tasks.join_next() => {
            let _ = shutdown_tx.send(());
            if let Some(result) = result {
                result??;
            }
        }
    }
    while let Some(result) = tasks.join_next().await {
        result??;
    }
    Ok((restart_requested, restart_profile))
}

#[allow(clippy::too_many_arguments)]
pub async fn run(
    cli: Cli,
    roots: RootSet,
    max_preview: u64,
    export_max_bytes: u64,
    limits: Limits,
    tls: Option<tokio_rustls::TlsAcceptor>,
    output_host: String,
    effective: EffectiveSettings,
    instance_ctx: Arc<RuntimeContext>,
) -> anyhow::Result<RunOutcome> {
    let plugin_env = PluginHostEnv::for_config_dir(&instance_ctx.base_dir);
    let plugins = Arc::new(
        PluginHost::load_with_env(&plugin_env, &effective.plugins)
            .with_format_limits(limits.format),
    );
    if !plugins.diagnostics.is_empty() {
        for diagnostic in &plugins.diagnostics {
            eprintln!("mirador: 插件：{diagnostic}");
        }
    }
    let default_root = std::env::current_dir()
        .ok()
        .and_then(|dir| std::fs::canonicalize(dir).ok())
        .map(|dir| dir.to_string_lossy().to_string());
    let mut state = AppState::with_roots(roots, max_preview)
        .with_verbose(cli.verbose)
        .with_tls(tls.is_some())
        .with_export_limits(export_max_bytes, cli.export_max_pages, cli.export_max_depth)
        .with_limits(limits)
        .with_archive_max_depth(cli.archive_max_depth)
        .with_plugins(plugins);
    let connection_config = ConnectionConfig::from_limits(limits.traffic.connections);

    let (listener, port) = bind_main_listener(&cli).await?;
    state = state.with_listen_ports(port);
    let runtime = Arc::new(build_runtime(
        effective,
        &state,
        port,
        tls.is_some(),
        default_root.clone(),
        &instance_ctx,
    ));
    let restart_signal = runtime.restart.clone();
    state = state.with_runtime(runtime.clone());

    let app = app(state.clone());

    let scheme = if tls.is_some() { "https" } else { "http" };
    let main_origin = format!("{scheme}://{}", format_addr(&output_host, port));
    let runtime_record = runtime_record(&instance_ctx, main_origin, port, &runtime, default_root);
    let runtime_guard = match instance::write_runtime(&instance_ctx.base_dir, &runtime_record) {
        Ok(guard) => Some(guard),
        Err(error) => {
            eprintln!("warning: could not record instance runtime state: {error}");
            None
        }
    };
    print_banner(
        &cli,
        &state.roots,
        max_preview,
        port,
        tls.is_some(),
        &output_host,
        instance_ctx.as_ref(),
    );

    let (restart_requested, restart_profile) = serve_until_stop(
        app,
        listener,
        tls,
        connection_config,
        restart_signal,
        &instance_ctx,
    )
    .await?;
    drop(runtime_guard);
    Ok(if restart_requested {
        RunOutcome::Restart {
            profile: restart_profile,
        }
    } else {
        RunOutcome::Stopped
    })
}

#[allow(clippy::too_many_arguments)]
pub(super) fn print_banner(
    cli: &Cli,
    roots: &RootSet,
    max_preview: u64,
    port: u16,
    tls: bool,
    output_host: &str,
    instance_ctx: &RuntimeContext,
) {
    let scheme = if tls { "https" } else { "http" };
    if APP_CSS.is_empty() || APP_JS.is_empty() {
        eprintln!(
            "warning: 内嵌 web 资产为空（app.css={} bytes, app.js={} bytes）；页面会丢样式或交互，请重新构建 web 资产",
            APP_CSS.len(),
            APP_JS.len()
        );
    }
    if cli.verbose {
        eprintln!(
            "assets: markdown.css={} B highlight.css={} B app.css={} B app.js={} B version={}",
            MARKDOWN_CSS.len(),
            HIGHLIGHT_CSS.len(),
            APP_CSS.len(),
            APP_JS.len(),
            crate::assets::asset_version()
        );
    }
    println!(
        "mirador {}  单文件离线只读目录与工作区浏览",
        env!("CARGO_PKG_VERSION")
    );
    if roots.is_single() {
        if let Some(root) = roots.primary_path() {
            println!("  root:        {}", root.display());
        }
    } else {
        println!("  roots:       {} 个", roots.len());
        for entry in roots.iter() {
            println!("  {}: {}", entry.name, entry.path.display());
        }
    }
    println!(
        "  listen:      {scheme}://{}",
        format_addr(output_host, port)
    );
    println!("  unit:        {}", instance_ctx.unit_name());
    println!("  config:      {}", instance_ctx.config_dir().display());
    println!(
        "  max preview: {}",
        if max_preview == 0 {
            "不限制".to_string()
        } else {
            format_size(max_preview)
        }
    );
    if cli.host == "0.0.0.0" || cli.host == "::" {
        eprintln!(
            "warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access"
        );
    }
}

pub(super) async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
