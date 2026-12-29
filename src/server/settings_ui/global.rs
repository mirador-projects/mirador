//! Global settings page: `mirador settings-link --global`.
//!
//! This is a link-addressed process independent from run units. It edits the
//! shared formatter paths/tools; run-unit settings are not shown here. It
//! follows the same link/session rules as the run-unit page.

use super::global_tx::{
    commit_global_updates, snapshot_config as snapshot_global_config, write_formatter_uploads,
};
use super::*;
use crate::plugin::PluginHostEnv;
use axum::body::{Body, Bytes};
use axum::http::header;
use futures_core::Stream;
use std::pin::Pin;
use std::task::{Context, Poll};
use tokio::sync::mpsc;

pub const GLOBAL_SETTINGS_CODE: &str = "global-settings";
const GLOBAL_DIR: &str = "global-settings";

fn global_runtime(base: &Path) -> Arc<RuntimeSettings> {
    use clap::Parser as _;
    let dir = base.join(GLOBAL_DIR);
    let lock_path = instance::settings_process_lock_path(base, GLOBAL_SETTINGS_CODE);
    let location = instance::InstanceLocation {
        config_id: "global".to_string(),
        config_dir: dir,
        name: "--global".to_string(),
    };
    let instance = Arc::new(RuntimeContext::new(
        base.to_path_buf(),
        RootSet::single_default(base.to_path_buf()),
        GLOBAL_SETTINGS_CODE.to_string(),
        lock_path,
        location,
    ));
    let cli = crate::cli::Cli::try_parse_from(["mirador"]).expect("内置默认参数必须可解析");
    let effective = EffectiveSettings::from_cli(&cli, base);
    let running = RunningState {
        roots: RootSet::single_default(base.to_path_buf()),
        main_port: 0,
    };
    let snapshot = RuntimeSnapshot {
        startup: effective.clone(),
        effective,
        running,
        listening_tls: false,
        default_root: None,
    };
    Arc::new(RuntimeSettings {
        snapshot: Arc::new(Mutex::new(snapshot)),
        csrf: random_nonce(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance,
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    })
}

fn global_state(base: &Path, runtime: Arc<RuntimeSettings>) -> AppState {
    let plugin_env = PluginHostEnv::for_config_dir(base);
    let plugins = Arc::new(PluginHost::load_with_env(&plugin_env, &BTreeMap::new()));
    AppState::new(base.to_path_buf(), 0)
        .with_runtime(runtime)
        .with_plugins(plugins)
}

pub async fn run_global_settings_process(base: PathBuf, ready_file: PathBuf) -> anyhow::Result<()> {
    let lock_path = instance::settings_process_lock_path(&base, GLOBAL_SETTINGS_CODE);
    let _process_lock = SettingsProcessLock::acquire(&lock_path)?;
    let runtime = global_runtime(&base);
    let link_path = runtime.instance.link_path();
    let generated = settings_link::generate_at_path(&link_path)?;
    let generated_hash = settings_link::load_active(&link_path).map(|record| record.hash);
    let (listener, port) = bind_settings()
        .await
        .ok_or_else(|| anyhow::anyhow!("无法绑定设置页端口"))?;
    let origin = format!("http://127.0.0.1:{port}");
    write_ready_file(&ready_file, &origin, &generated)?;
    let state = global_state(&base, runtime);
    let stop_path = instance::settings_stop_path(&base, GLOBAL_SETTINGS_CODE);
    let shutdown = global_shutdown(stop_path.clone(), generated.expires_unix);
    let result = axum::serve(listener, global_settings_app(state))
        .with_graceful_shutdown(shutdown)
        .await;
    let _ = std::fs::remove_file(&ready_file);
    let _ = std::fs::remove_file(&stop_path);
    if let Some(expected_hash) = generated_hash.as_deref() {
        let _ = settings_link::revoke_if_hash(&link_path, expected_hash);
    }
    result.map_err(|error| anyhow::anyhow!("全局设置页服务失败：{error}"))
}

async fn global_shutdown(stop_path: PathBuf, expires_unix: u64) {
    let mut tick = tokio::time::interval(Duration::from_millis(150));
    loop {
        tokio::select! {
            _ = shutdown_signal() => break,
            _ = tick.tick() => {
                if stop_path.exists() || settings_link::now_unix() >= expires_unix {
                    break;
                }
            }
        }
    }
}

pub fn global_settings_app(state: AppState) -> Router {
    let router = Router::new()
        .route(
            "/settings",
            get(global_settings_page).post(global_settings_save),
        )
        .route("/settings/lock", any(settings_lock));
    with_settings_assets(router)
        .fallback(settings_not_found)
        .with_state(state)
        .layer(CompressionLayer::new())
}

async fn global_settings_document(
    _state: &AppState,
    status: StatusCode,
    body: String,
    is_head: bool,
) -> Response {
    let nonce = random_nonce();
    let head = document_head(
        crate::assets::asset_version(),
        &nonce,
        &DocumentHead {
            html_class: "settings-standalone-html js",
            title: "全局设置",
            description: None,
            noindex: true,
            style_links: "",
            scripts: "",
        },
    );
    let html = format!(
        "{head}<body class=\"settings-standalone-body\" data-page=\"settings\" data-islands=\"settings\">\
         <main class=\"settings-standalone-main\">{body}</main></body></html>"
    );
    let extra_headers = vec![
        ("Content-Security-Policy", settings_csp_header(&nonce)),
        ("X-Frame-Options", "DENY".to_string()),
        ("Referrer-Policy", "same-origin".to_string()),
    ];
    html_response(status, html, is_head, &extra_headers)
}

async fn global_session_ended_page(state: &AppState, message: &str) -> Response {
    let body = format!(
        "<div class=\"content-card settings-standalone-card settings-session-ended\">\
         <header class=\"settings-standalone-head\"><h1>全局设置</h1></header>\
         <p class=\"settings-ended-message\" role=\"alert\">{}</p></div>",
        escape_html(message)
    );
    global_settings_document(state, StatusCode::NOT_FOUND, body, false).await
}

fn session_cookie_header(runtime: &RuntimeSettings, session: &str, tls: bool) -> String {
    let mut cookie = format!(
        "{}={session}; Path=/settings; HttpOnly; SameSite=Strict",
        settings_cookie_name(runtime)
    );
    if tls {
        cookie.push_str("; Secure");
    }
    cookie
}

fn issue_global_session(
    runtime: &Arc<RuntimeSettings>,
    record: &settings_link::LinkRecord,
) -> String {
    let session = random_hex(32);
    let now = Instant::now();
    let remaining = record
        .expires_unix
        .saturating_sub(settings_link::now_unix())
        .max(1);
    let mut sessions = runtime.settings_sessions.lock().unwrap();
    sessions.retain(|_, existing| existing.expires > now && existing.link_hash == record.hash);
    sessions.insert(
        session.clone(),
        SettingsSession {
            expires: now + Duration::from_secs(remaining),
            link_hash: record.hash.clone(),
            flash: None,
            last_seen: now,
            pending_lock: None,
        },
    );
    session
}

fn global_expired_message() -> String {
    "设置链接已失效，请重新运行 mirador settings-link --global 生成新链接。".to_string()
}

async fn global_settings_page(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    if internal_marker(&query) != Some("settings") {
        return settings_not_found_response(method == Method::HEAD);
    }
    if method != Method::GET && method != Method::HEAD {
        return settings_method_not_allowed();
    }
    let Some(runtime) = state.runtime.clone() else {
        return settings_not_found_response(method == Method::HEAD);
    };
    if method == Method::GET
        && let Some(access) = query.get("access")
    {
        let link_path = runtime.instance.link_path();
        let Some(record) = settings_link::validate_active(&link_path, access) else {
            return global_session_ended_page(&state, &global_expired_message()).await;
        };
        let session = issue_global_session(&runtime, &record);
        let cookie = session_cookie_header(&runtime, &session, state.tls);
        return see_other_with_headers(
            "/settings?__mirador=settings",
            &[
                ("set-cookie", cookie.as_str()),
                ("referrer-policy", "no-referrer"),
            ],
        );
    }
    let Some((session_token, session_ms)) = settings_session_state(&runtime, &headers) else {
        if query.get("ping").is_some_and(|value| value == "1") {
            return settings_not_found_response(method == Method::HEAD);
        }
        return global_session_ended_page(&state, &global_expired_message()).await;
    };
    if query.get("ping").is_some_and(|value| value == "1") {
        return text_response(StatusCode::OK, "ok");
    }
    let flash = {
        let mut sessions = runtime.settings_sessions.lock().unwrap();
        match sessions.get_mut(&session_token) {
            Some(session) => {
                session.last_seen = Instant::now();
                if session.flash == Some(SettingsFlash::Saved) {
                    session.flash.take();
                    true
                } else {
                    false
                }
            }
            None => false,
        }
    };
    let body = render_global_settings_page(
        &runtime,
        &runtime.instance.base_dir,
        session_ms,
        None,
        flash,
        None,
    );
    let mut response =
        global_settings_document(&state, StatusCode::OK, body, method == Method::HEAD).await;
    if method == Method::HEAD {
        *response.body_mut() = Body::empty();
    }
    response
}

async fn global_error_response(
    state: &AppState,
    runtime: &Arc<RuntimeSettings>,
    session_ms: u64,
    form: &HashMap<String, String>,
    message: &str,
    status: StatusCode,
    wants_json: bool,
) -> Response {
    if wants_json {
        return save_json_error(message, SaveErrorDialog::Confirm, status);
    }
    let body = render_global_settings_page(
        runtime,
        &runtime.instance.base_dir,
        session_ms,
        Some(form),
        false,
        Some(message),
    );
    global_settings_document(state, status, body, false).await
}

fn global_paths_section(base_dir: &Path) -> String {
    let tools = base_dir.join("tools").display().to_string();
    let copy_icon = icon("copy");
    let row = |label: &str, id: &str, value: &str, copy_label: &str| {
        format!(
            "<div class=\"settings-config-row\"><dt>{label}</dt>\
             <dd class=\"settings-config-path-row\">\
             <code class=\"settings-config-path\" id=\"{id}\" title=\"{value}\">{value}</code>\
             <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#{id}\" aria-label=\"{copy_label}\" title=\"{copy_label}\">{copy_icon}</button>\
             </dd></div>",
            label = escape_html(label),
            id = id,
            value = escape_html(value),
            copy_icon = copy_icon,
            copy_label = escape_html(copy_label),
        )
    };
    format!(
        "<section class=\"settings-config-banner\" id=\"settings-config-banner\">\
         <div class=\"settings-config-head\"><span class=\"settings-config-icon\">{head_icon}</span>\
         <div class=\"settings-config-heading\"><span class=\"settings-config-title\">配置文件位置</span></div></div>\
         <div class=\"settings-config-grid is-single\"><section class=\"settings-config-section\">\
         <dl class=\"settings-config-rows\">{plugins}{tools}</dl>\
         </section></div></section>",
        head_icon = icon("folder"),
        plugins = row(
            "插件与格式化器",
            "settings-plugins-path",
            &crate::settings::plugins_path_display_in(Some(base_dir)),
            "复制插件与格式化器路径"
        ),
        tools = row(
            "工具目录",
            "settings-tools-path",
            &tools,
            "复制工具目录路径"
        ),
    )
}

fn global_formatters_section(form: Option<&HashMap<String, String>>, base_dir: &Path) -> String {
    let (plugin_config, _) = crate::plugin::load_plugin_config_in(Some(base_dir));
    let upload_limit_field = limit_size_field_html(
        form,
        "format_max_upload_bytes",
        "格式化器上传上限",
        &plugin_config.format_max_upload_bytes,
    );
    let mut rows = String::new();
    for (command, label) in PluginHost::formatter_tool_commands() {
        let name = format!("formatter_path_{command}");
        let file_name = format!("formatter_file_{command}");
        let value = form
            .and_then(|values| values.get(&name))
            .cloned()
            .or_else(|| plugin_config.formatter_paths.get(command).cloned())
            .unwrap_or_default();
        let uploaded = is_uploaded_tool_path(base_dir, command, &value);
        let short_label = label.rsplit(" · ").next().unwrap_or(label);
        let file_aria_label = format!("上传 {command} 可执行文件");
        let remove_aria_label = format!("移除 {short_label} 上传文件");
        let picker = path_picker_html(&PathPickerInput {
            field_name: &name,
            file_name: &file_name,
            value: &value,
            placeholder: "不填则自动查找",
            path_title: "选择本机可执行文件上传（会替换路径）",
            accept: None,
            file_aria_label: &file_aria_label,
            remove_aria_label: &remove_aria_label,
            input_aria_label: Some(label),
            uploaded,
        });
        rows.push_str(&format!(
            "<div class=\"settings-field\"><span>{label}</span>{picker}</div>",
            label = escape_html(label),
            picker = picker,
        ));
    }
    format!(
        "<details class=\"settings-group settings-disclosure\" open>\
         <summary class=\"settings-summary\"><span class=\"settings-summary-text\">\
         <span class=\"settings-summary-title\">格式化器与工具</span>\
         <span class=\"settings-summary-desc\">没填路径也没上传时，自动查找 PATH 或使用内置格式化器</span></span>\
         <span class=\"settings-summary-actions\"><span class=\"settings-summary-flags\" data-summary-flags></span>\
         <span class=\"settings-disclosure-chevron\">{chevron}</span></span></summary>\
         <div class=\"settings-disclosure-body\">{rows}{upload_limit_field}</div></details>",
        chevron = icon("chevron"),
        rows = rows,
        upload_limit_field = upload_limit_field,
    )
}

fn global_confirm_dialog(confirm_error: Option<&str>) -> String {
    let confirm_open_attr = if confirm_error.is_some() {
        let field_attr = settings_error_field(confirm_error.unwrap_or(""))
            .map(|field| format!(" data-confirm-field=\"{field}\""))
            .unwrap_or_default();
        format!(" data-open-confirm=\"1\" data-confirm-action=\"save\"{field_attr}")
    } else {
        String::new()
    };
    let confirm_error_hidden = if confirm_error.is_some() {
        ""
    } else {
        " hidden"
    };
    let confirm_error_text = escape_html(confirm_error.unwrap_or(""));
    format!(
        "<dialog class=\"settings-profile-dialog settings-confirm-dialog\" id=\"settings-confirm-dialog\" aria-modal=\"true\" aria-labelledby=\"settings-confirm-title\" aria-describedby=\"settings-confirm-desc settings-confirm-restart\"{confirm_open_attr}>\
         <form class=\"settings-profile-form\" id=\"settings-confirm-form\" method=\"dialog\">\
         <div class=\"settings-profile-head\"><span class=\"settings-profile-icon\">{icon}</span>\
         <div class=\"settings-profile-heading\"><h2 class=\"settings-profile-title\" id=\"settings-confirm-title\">确认保存设置</h2>\
         <p class=\"settings-profile-desc\" id=\"settings-confirm-desc\">确认后保存到全局配置。</p></div></div>\
         <div class=\"settings-confirm-groups\" id=\"settings-confirm-changes-list\"></div>\
         <div class=\"settings-confirm-note\" id=\"settings-confirm-restart\" role=\"note\">{info_icon}\
         <p>保存不影响正在运行的实例，重启后生效。</p></div>\
         <div class=\"settings-dialog-error-area\" id=\"settings-confirm-error-area\"{confirm_error_hidden}>\
         <p class=\"settings-profile-error\" id=\"settings-confirm-error\" role=\"alert\"{confirm_error_hidden}>{confirm_error_text}</p>\
         <button class=\"action settings-dialog-goto\" type=\"button\" id=\"settings-confirm-goto\" hidden>定位到问题字段</button></div>\
         {busy}\
         <div class=\"settings-profile-actions\"><button class=\"action\" type=\"button\" id=\"settings-confirm-cancel\">取消</button>\
         <button class=\"action primary\" type=\"button\" id=\"settings-confirm-confirm\">确认保存</button></div>\
         </form></dialog>",
        confirm_open_attr = confirm_open_attr,
        confirm_error_hidden = confirm_error_hidden,
        confirm_error_text = confirm_error_text,
        busy = CONFIRM_BUSY_ROW,
        icon = icon("description"),
        info_icon = icon("info"),
    )
}

fn render_global_settings_page(
    runtime: &RuntimeSettings,
    base_dir: &Path,
    session_ms: u64,
    form: Option<&HashMap<String, String>>,
    flash: bool,
    error: Option<&str>,
) -> String {
    let notice = if flash {
        "<p class=\"source-note source-notice settings-saved\" id=\"settings-saved-status\" role=\"status\">全局设置已保存。</p>".to_string()
    } else {
        String::new()
    };
    format!(
        "<div class=\"content-card settings-standalone-card settings-global-page\" id=\"settings-page\" data-session-ms=\"{session_ms}\">\
         <header class=\"settings-standalone-head\"><h1>全局设置</h1></header>\
         {notice}{paths}{form_start}\
         <input type=\"hidden\" name=\"csrf\" value=\"{csrf}\">\
         <input type=\"hidden\" name=\"plugins_revision\" value=\"{plugins_revision}\">\
         {formatters}\
         <div class=\"settings-actions\"><button class=\"action primary\" type=\"submit\" name=\"action\" value=\"save\">保存</button></div>\
         </form>{confirm_dialog}</div>",
        session_ms = session_ms,
        notice = notice,
        paths = global_paths_section(base_dir),
        form_start = "<form class=\"settings-form\" id=\"global-settings-form\" method=\"post\" enctype=\"multipart/form-data\" action=\"/settings?__mirador=settings\">",
        csrf = escape_html(&runtime.csrf),
        plugins_revision = escape_html(&crate::plugin::plugin_config_revision_in(base_dir)),
        formatters = global_formatters_section(form, base_dir),
        confirm_dialog = global_confirm_dialog(error),
    )
}

struct GlobalSaveFailure<'a> {
    state: &'a AppState,
    runtime: &'a Arc<RuntimeSettings>,
    session_ms: u64,
    form: &'a HashMap<String, String>,
    wants_json: bool,
}

impl GlobalSaveFailure<'_> {
    async fn response(&self, message: &str, status: StatusCode) -> Response {
        global_error_response(
            self.state,
            self.runtime,
            self.session_ms,
            self.form,
            message,
            status,
            self.wants_json,
        )
        .await
    }
}

struct NdjsonStream(mpsc::Receiver<String>);

impl Stream for NdjsonStream {
    type Item = Result<Bytes, std::convert::Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.0.poll_recv(cx) {
            Poll::Ready(Some(line)) => Poll::Ready(Some(Ok(Bytes::from(line)))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}

fn ndjson_line(value: serde_json::Value) -> String {
    format!("{value}\n")
}

fn ndjson_response(receiver: mpsc::Receiver<String>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from_stream(NdjsonStream(receiver)))
        .expect("ndjson response has valid headers")
}

fn global_error_payload(message: &str) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": message,
        "field": settings_error_field(message),
        "dialog": SaveErrorDialog::Confirm.name(),
    })
}

fn formatter_validation_error_payload(issues: &[FormatterIssue]) -> serde_json::Value {
    serde_json::json!({
        "ok": false,
        "error": FormatterIssue::summary(issues),
        "field": issues.first().map(|issue| issue.field.clone()),
        "dialog": SaveErrorDialog::Confirm.name(),
        "errors": issues.iter().map(|issue| serde_json::json!({
            "field": issue.field,
            "message": issue.message,
        })).collect::<Vec<_>>(),
    })
}

fn global_save_success_payload(
    base_dir: &Path,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    serde_json::json!({
        "ok": true,
        "action": "save",
        "redirect": "/settings?__mirador=settings",
        "plugins_revision": crate::plugin::plugin_config_revision_in(base_dir),
        "uploaded": uploaded,
    })
}

/// Everything a streamed global save needs after validation passed; kept in
/// one struct so the async job stays readable and within argument limits.
struct StreamingGlobalSave {
    runtime: Arc<RuntimeSettings>,
    base_dir: PathBuf,
    expected_plugins: String,
    upload_limit: Option<String>,
    formatter_paths: BTreeMap<String, String>,
    formatter_uploads: BTreeMap<String, Vec<u8>>,
    uploaded: serde_json::Map<String, serde_json::Value>,
    targets: Vec<FormatterTarget>,
}

/// Run formatter probes while streaming progress events, then prepare and
/// commit the global update with the same transaction used by the JSON path.
fn start_streaming_global_save(save: StreamingGlobalSave) -> Response {
    let StreamingGlobalSave {
        runtime,
        base_dir,
        expected_plugins,
        upload_limit,
        formatter_paths,
        formatter_uploads,
        uploaded,
        targets,
    } = save;
    let (tx, rx) = mpsc::channel::<String>(32);
    let progress_tx = tx.clone();
    tokio::spawn(async move {
        let issues = validate_formatter_targets(targets, move |progress| {
            let event = serde_json::json!({
                "progress": { "done": progress.done, "total": progress.total }
            });
            let _ = progress_tx.try_send(ndjson_line(event));
        })
        .await;
        if !issues.is_empty() {
            let _ = tx
                .send(ndjson_line(formatter_validation_error_payload(&issues)))
                .await;
            return;
        }
        let _guard = runtime.save_lock.lock().await;
        let prepared = match prepare_global_plugins(
            &base_dir,
            &expected_plugins,
            formatter_paths,
            upload_limit,
        ) {
            Ok(prepared) => prepared,
            Err((message, _status)) => {
                let _ = tx.send(ndjson_line(global_error_payload(&message))).await;
                return;
            }
        };
        let commit = write_global_settings(&base_dir, &formatter_uploads, &prepared);
        drop(prepared);
        if let Err((message, _status)) = commit {
            let _ = tx.send(ndjson_line(global_error_payload(&message))).await;
            return;
        }
        let _ = tx
            .send(ndjson_line(global_save_success_payload(
                &base_dir, &uploaded,
            )))
            .await;
    });
    ndjson_response(rx)
}

async fn global_settings_save(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    multipart: Multipart,
) -> Response {
    if let Some(response) = save_route_guard(&query, &method) {
        return response;
    }
    let Some(runtime) = state.runtime.clone() else {
        return settings_not_found_response(false);
    };
    let streaming = wants_ndjson_response(&headers);
    let wants_json = wants_json_response(&headers) || streaming;
    let (session_token, session_ms) =
        match require_settings_session(&state, &runtime, &headers, wants_json).await {
            Ok(session) => session,
            Err(response) => return response,
        };
    let _guard = if streaming {
        None
    } else {
        Some(runtime.save_lock.lock().await)
    };
    let SaveFormData {
        form,
        formatter_uploads,
        ..
    } = match read_save_form(&state, wants_json, multipart).await {
        Ok(data) => data,
        Err(response) => return response,
    };
    if let Err(response) =
        validate_save_request(&state, &runtime, &headers, &form, wants_json).await
    {
        return response;
    }
    let failure = GlobalSaveFailure {
        state: &state,
        runtime: &runtime,
        session_ms,
        form: &form,
        wants_json,
    };
    let base_dir = runtime.instance.base_dir.clone();
    let Some(expected_plugins) = form
        .get("plugins_revision")
        .map(String::as_str)
        .filter(|revision| !revision.is_empty())
    else {
        return failure
            .response(
                "全局设置页缺少配置版本，请刷新设置页后重试",
                StatusCode::BAD_REQUEST,
            )
            .await;
    };
    let (upload_limit, upload_limit_bytes) = match global_upload_limit_from_form(&base_dir, &form) {
        Ok(limit) => limit,
        Err(message) => {
            return failure.response(&message, StatusCode::BAD_REQUEST).await;
        }
    };
    let mut formatter_paths = match formatter_paths_from_form(&form) {
        Ok(paths) => paths,
        Err(message) => {
            return failure.response(&message, StatusCode::BAD_REQUEST).await;
        }
    };
    if let Err(message) = validate_formatter_upload_sizes(&formatter_uploads, upload_limit_bytes) {
        return failure
            .response(&message, StatusCode::PAYLOAD_TOO_LARGE)
            .await;
    }
    // One slot holds one value: a new path submitted together with a file is a
    // conflict (old page / no-JS), while the current saved value is the old
    // echo and the upload replaces it. Kept after path validation and the
    // upload limit, before the revision check.
    let current_plugin_config = crate::plugin::load_plugin_config_in(Some(&base_dir)).0;
    for command in formatter_uploads.keys() {
        let Some(submitted) = formatter_paths.get(command) else {
            continue;
        };
        let current = current_plugin_config
            .formatter_paths
            .get(command)
            .map(String::as_str)
            .unwrap_or("");
        if submitted != current {
            return failure
                .response(
                    &format!("格式化器 {command} 不能既填路径又上传文件，请刷新页面后重试。"),
                    StatusCode::BAD_REQUEST,
                )
                .await;
        }
    }
    let mut uploaded = serde_json::Map::new();
    for (command, bytes) in &formatter_uploads {
        let path = uploaded_tool_path(&base_dir, command, bytes);
        let path_text = path.to_string_lossy().to_string();
        uploaded.insert(
            format!("formatter_path_{command}"),
            serde_json::Value::String(path_text.clone()),
        );
        formatter_paths.insert(command.clone(), path_text);
    }
    let targets = collect_formatter_targets(&base_dir, &formatter_paths, &formatter_uploads);
    if streaming {
        return start_streaming_global_save(StreamingGlobalSave {
            runtime: runtime.clone(),
            base_dir,
            expected_plugins: expected_plugins.to_string(),
            upload_limit,
            formatter_paths,
            formatter_uploads,
            uploaded,
            targets,
        });
    }
    let issues = validate_formatter_targets(targets, |_| {}).await;
    if !issues.is_empty() {
        if wants_json {
            return json_response(
                StatusCode::BAD_REQUEST,
                formatter_validation_error_payload(&issues),
            );
        }
        let mut message = FormatterIssue::summary(&issues);
        for issue in &issues {
            message.push(' ');
            message.push_str(&issue.message);
        }
        return failure.response(&message, StatusCode::BAD_REQUEST).await;
    }
    let prepared =
        match prepare_global_plugins(&base_dir, expected_plugins, formatter_paths, upload_limit) {
            Ok(prepared) => prepared,
            Err((message, status)) => {
                return failure.response(&message, status).await;
            }
        };
    let commit = write_global_settings(&base_dir, &formatter_uploads, &prepared);
    drop(prepared);
    if let Err((message, status)) = commit {
        return failure.response(&message, status).await;
    }
    global_save_success(&base_dir, &runtime, &session_token, wants_json, &uploaded)
}

/// Snapshot `plugins.toml`, write uploaded tools and commit the staged plugins
/// update as one unit. Errors use the same product messages as the individual
/// steps; rollback runs before the plugins lock is released.
fn write_global_settings(
    base_dir: &Path,
    uploads: &BTreeMap<String, Vec<u8>>,
    prepared_plugins: &crate::plugin::PreparedPluginConfigUpdate,
) -> Result<(), (String, StatusCode)> {
    let plugins_path = base_dir.join("plugins.toml");
    let plugins_snapshot = snapshot_global_config(&plugins_path);
    let created_tools = write_formatter_uploads(base_dir, uploads).map_err(|message| {
        (
            format!("保存全局设置失败：{message}"),
            StatusCode::INTERNAL_SERVER_ERROR,
        )
    })?;
    commit_global_updates(
        &plugins_path,
        &plugins_snapshot,
        prepared_plugins,
        &created_tools,
    )
}

fn global_save_success(
    base_dir: &Path,
    runtime: &Arc<RuntimeSettings>,
    session_token: &str,
    wants_json: bool,
    uploaded: &serde_json::Map<String, serde_json::Value>,
) -> Response {
    if wants_json {
        return json_response(
            StatusCode::OK,
            global_save_success_payload(base_dir, uploaded),
        );
    }
    if let Some(session) = runtime
        .settings_sessions
        .lock()
        .unwrap()
        .get_mut(session_token)
    {
        session.flash = Some(SettingsFlash::Saved);
    }
    see_other("/settings?__mirador=settings")
}

fn prepare_global_plugins(
    base_dir: &Path,
    expected_revision: &str,
    formatter_paths: BTreeMap<String, String>,
    upload_limit: Option<String>,
) -> Result<crate::plugin::PreparedPluginConfigUpdate, (String, StatusCode)> {
    crate::plugin::prepare_plugin_config_update_in(base_dir, expected_revision, |config| {
        config.formatter_paths = formatter_paths;
        if let Some(limit) = upload_limit {
            config.format_max_upload_bytes = limit;
        }
        Ok(())
    })
    .map_err(|message| {
        let status = if message.contains("已被其他实例修改") {
            StatusCode::CONFLICT
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        };
        (format!("保存全局设置失败：{message}"), status)
    })
}

fn global_upload_limit_from_form(
    base_dir: &Path,
    form: &HashMap<String, String>,
) -> Result<(Option<String>, u64), String> {
    if !form.contains_key("format_max_upload_bytes")
        && !form.contains_key("format_max_upload_bytes_value")
    {
        return Ok((
            None,
            crate::plugin::format_max_upload_limit_in(Some(base_dir)),
        ));
    }
    let raw = form_size_value(form, "format_max_upload_bytes", "格式化器上传上限", None)?;
    let bytes =
        crate::cli::parse_size_for(&raw, "格式化器上传上限").map_err(|error| error.to_string())?;
    if bytes == 0 {
        return Err("格式化器上传上限必须大于 0".to_string());
    }
    Ok((Some(raw), bytes))
}

fn validate_formatter_upload_sizes(
    uploads: &BTreeMap<String, Vec<u8>>,
    limit: u64,
) -> Result<(), String> {
    for bytes in uploads.values() {
        if bytes.len() as u64 > limit {
            return Err(format!(
                "可执行文件超过上传上限（{}）",
                crate::limits::size_label(limit)
            ));
        }
    }
    Ok(())
}
