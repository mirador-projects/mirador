//! Listen-address preflight for a settings save: resolve the host and verify
//! that the target port can be bound before the profile is written.

use crate::domain::settings::StoredSettings;

use crate::domain::settings::fields::SettingsFormError;
use crate::http::addr::format_addr;
use crate::http::state::AppState;

pub(crate) async fn validate_listen_preflight(
    state: &AppState,
    running_main_port: Option<u16>,
    stored: &StoredSettings,
) -> Result<(), SettingsFormError> {
    let host = stored.host.as_deref().unwrap_or("127.0.0.1");
    // The unified settings process is not bound to a fixed launch record; the
    // current live port comes from the request-time live check, with the
    // in-process test harness's `state.main_port()` kept as a fallback.
    let current_port = running_main_port.or(state.main_port());
    let port = stored.port.unwrap_or(current_port.unwrap_or(8000));
    if port == 0 {
        return Err(SettingsFormError::field(
            crate::core::copy::RUN_PORT_RANGE_MESSAGE,
            "port",
        ));
    }
    if tokio::net::lookup_host((host, port)).await.is_err() {
        return Err(SettingsFormError::field(
            format!("监听地址无法解析：{host}"),
            "host",
        ));
    }
    if current_port != Some(port) {
        match tokio::net::TcpListener::bind(format_addr(host, port)).await {
            Ok(listener) => drop(listener),
            Err(_) => {
                return Err(SettingsFormError::field(
                    format!("无法监听 {host}:{port}，端口可能被占用"),
                    "port",
                ));
            }
        }
    }
    Ok(())
}
