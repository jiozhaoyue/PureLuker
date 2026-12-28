use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

mod shell_config;
mod shell_server;
#[cfg(not(mobile))]
mod desktop_tray;

use shell_config::{apply_cli_overrides, config_dir, detect_lan_ipv4s, is_portable_mode, load_config, record_launch_and_check_safe_mode, save_config, ShellConfig};
use shell_server::{read_ca_cert_pem, ShellLogEntry, ShellServerStatus, UnifiedShellState};
use std::sync::atomic::Ordering;

fn shared_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn build_http_client_for_shell(cfg: &ShellConfig) -> Result<reqwest::Client, String> {
    if cfg.upstream_proxy_url.is_empty() && !cfg.accept_invalid_certs {
        return Ok(shared_http_client().clone());
    }
    let mut b = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .danger_accept_invalid_certs(cfg.accept_invalid_certs);
    if !cfg.upstream_proxy_url.is_empty() {
        let proxy = reqwest::Proxy::all(&cfg.upstream_proxy_url)
            .map_err(|e| format!("invalid upstream proxy url: {e}"))?;
        b = b.proxy(proxy);
    }
    b.build().map_err(|e| format!("failed to build http client: {e}"))
}


fn check_outbound_endpoint_guard(cfg: &ShellConfig, url: &str) -> Result<(), String> {
    if !cfg.endpoint_guard_enabled {
        return Ok(());
    }
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("invalid url: {e}"))?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if host.is_empty() || host == "localhost" || host == "127.0.0.1" || host == "::1" {
        return Ok(());
    }
    let allowed = cfg.allowed_outbound_hosts.iter().any(|h| {
        h == "*" || h == &host || (h.starts_with("*.") && host.ends_with(&h[1..]))
    });
    if !allowed {
        return Err(format!("PURELUKER_ENDPOINT_AUTH_REQUIRED:{host}"));
    }
    Ok(())
}

fn drain_valid_utf8(pending: &mut Vec<u8>) -> String {
    match std::str::from_utf8(pending) {
        Ok(s) => {
            let out = s.to_string();
            pending.clear();
            out
        }
        Err(e) => {
            let valid_up_to = e.valid_up_to();
            if let Some(_invalid_len) = e.error_len() {
                let out = String::from_utf8_lossy(pending).to_string();
                pending.clear();
                out
            } else {
                let out = String::from_utf8_lossy(&pending[..valid_up_to]).to_string();
                pending.drain(..valid_up_to);
                out
            }
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ThinProxyRequest {
    pub request_id: String,
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
    pub body_base64: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ThinProxyResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub body_base64: String,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 0x3f) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 0x3f) as usize] as char } else { '=' });
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        if b.is_ascii_whitespace() || b == b'=' {
            continue;
        }
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("invalid base64 character".into()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
pub struct ThinStreamEvent {
    pub request_id: String,
    pub chunk: Option<String>,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct MultiWvOpenRequest {
    pub id: String,
    pub url: String,
    pub visible: Option<bool>,
    pub user_agent_mode: Option<String>,
    pub idle_timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MultiWvMessageEvent {
    pub id: String,
    pub payload: String,
}

#[derive(Default)]
struct MultiWvState {
    generations: Mutex<HashMap<String, u64>>,
}

fn wv_label(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err("invalid webview id".into());
    }
    Ok(format!("pl_wv_{id}"))
}

fn build_headers(map: &Option<HashMap<String, String>>) -> HeaderMap {
    let mut out = HeaderMap::new();
    if let Some(m) = map {
        for (k, v) in m {
            if let (Ok(name), Ok(val)) = (HeaderName::from_str(k), HeaderValue::from_str(v)) {
                out.insert(name, val);
            }
        }
    }
    out
}

/// Thin-shell HTTP forwarder: zero provider/business logic in Rust.
#[tauri::command]
async fn pureluker_http_forward(
    shell: tauri::State<'_, UnifiedShellState>,
    req: ThinProxyRequest,
) -> Result<ThinProxyResponse, String> {
    let cfg = shell.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    check_outbound_endpoint_guard(&cfg, &req.url)?;
    let client = build_http_client_for_shell(&cfg)?;
    let method = reqwest::Method::from_str(req.method.as_deref().unwrap_or("POST"))
        .map_err(|e| format!("invalid method: {e}"))?;
    let mut builder = client
        .request(method, &req.url)
        .timeout(Duration::from_secs(cfg.request_timeout_secs))
        .headers(build_headers(&req.headers));
    if let Some(b64) = req.body_base64 {
        builder = builder.body(decode_base64(&b64)?);
    } else if let Some(body) = req.body {
        builder = builder.body(body);
    }
    let resp = builder.send().await.map_err(|e| format!("upstream error: {e}"))?;
    let status = resp.status().as_u16();
    let mut headers = HashMap::new();
    for (k, v) in resp.headers() {
        if let Ok(val) = v.to_str() {
            headers.insert(k.to_string(), val.to_string());
        }
    }
    let raw_bytes = resp.bytes().await.map_err(|e| format!("read error: {e}"))?;
    let body = String::from_utf8_lossy(&raw_bytes).to_string();
    let body_base64 = encode_base64(&raw_bytes);
    Ok(ThinProxyResponse { status, headers, body, body_base64 })
}

/// Thin-shell SSE stream forwarder: emits `pureluker://stream` chunks back to the WebView.
#[tauri::command]
async fn pureluker_sse_forward(
    app: AppHandle,
    shell: tauri::State<'_, UnifiedShellState>,
    req: ThinProxyRequest,
) -> Result<u16, String> {
    let cfg = shell.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    check_outbound_endpoint_guard(&cfg, &req.url)?;
    let client = build_http_client_for_shell(&cfg)?;
    let method = reqwest::Method::from_str(req.method.as_deref().unwrap_or("POST"))
        .map_err(|e| format!("invalid method: {e}"))?;
    let mut builder = client.request(method, &req.url).headers(build_headers(&req.headers));
    if let Some(b64) = req.body_base64 {
        builder = builder.body(decode_base64(&b64)?);
    } else if let Some(body) = req.body {
        builder = builder.body(body);
    }
    let resp = builder.send().await.map_err(|e| format!("upstream error: {e}"))?;
    let status = resp.status().as_u16();
    let req_id = req.request_id.clone();

    tauri::async_runtime::spawn(async move {
        let mut stream = resp.bytes_stream();
        let mut utf8_pending: Vec<u8> = Vec::new();
        while let Some(item) = stream.next().await {
            match item {
                Ok(bytes) => {
                    utf8_pending.extend_from_slice(&bytes);
                    let chunk_text = drain_valid_utf8(&mut utf8_pending);
                    if !chunk_text.is_empty() {
                        let _ = app.emit(
                            "pureluker://stream",
                            ThinStreamEvent {
                                request_id: req_id.clone(),
                                chunk: Some(chunk_text),
                                done: false,
                                error: None,
                            },
                        );
                    }
                }
                Err(err) => {
                    let _ = app.emit(
                        "pureluker://stream",
                        ThinStreamEvent {
                            request_id: req_id.clone(),
                            chunk: None,
                            done: true,
                            error: Some(err.to_string()),
                        },
                    );
                    return;
                }
            }
        }
        if !utf8_pending.is_empty() {
            let _ = app.emit(
                "pureluker://stream",
                ThinStreamEvent {
                    request_id: req_id.clone(),
                    chunk: Some(String::from_utf8_lossy(&utf8_pending).to_string()),
                    done: false,
                    error: None,
                },
            );
        }
        let _ = app.emit(
            "pureluker://stream",
            ThinStreamEvent {
                request_id: req_id,
                chunk: None,
                done: true,
                error: None,
            },
        );
    });

    Ok(status)
}

/// Generic Multi-WebView primitive: open or reuse secondary WebviewWindow (zero business logic).
#[tauri::command]
async fn host_wv_open(
    app: AppHandle,
    state: tauri::State<'_, MultiWvState>,
    req: MultiWvOpenRequest,
) -> Result<(), String> {
    let label = wv_label(&req.id)?;
    let parsed_url = req.url.parse::<tauri::Url>().map_err(|e| format!("invalid url: {e}"))?;
    if parsed_url.scheme() != "http" && parsed_url.scheme() != "https" {
        return Err("only http/https urls are permitted".into());
    }
    let visible = req.visible.unwrap_or(false);

    if let Some(existing) = app.get_webview_window(&label) {
        if visible {
            let _ = existing.show();
        } else {
            let _ = existing.hide();
        }
    } else {
        let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
            .title(&req.id)
            .visible(visible);

        #[cfg(not(mobile))]
        {
            builder = builder.inner_size(1100.0, 760.0);
        }

        if matches!(req.user_agent_mode.as_deref(), Some("desktop") | Some("chrome")) {
            builder = builder.user_agent(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
            );
        }

        let init_bridge = format!(
            "window.__HOST_WEBVIEW_ID__ = {}; window.__HOST_WEBVIEW_POST__ = function(payload) {{ try {{ var inv = window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke; if (inv) inv('host_wv_emit_host', {{ id: {}, payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }}); }} catch (_) {{}} }};",
            serde_json::to_string(&req.id).unwrap_or_else(|_| r#""""#.to_string()),
            serde_json::to_string(&req.id).unwrap_or_else(|_| r#""""#.to_string()),
        );
        builder = builder.initialization_script(&init_bridge);
        builder.build().map_err(|e| format!("failed to create webview window: {e}"))?;
    }

    let gen_id = {
        let mut guard = state.generations.lock().map_err(|_| "state lock poisoned".to_string())?;
        let next = guard.get(&label).copied().unwrap_or(0) + 1;
        guard.insert(label.clone(), next);
        next
    };

    if let Some(timeout_ms) = req.idle_timeout_ms {
        if timeout_ms > 0 {
            let app_clone = app.clone();
            let label_clone = label.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(timeout_ms));
                let still_same = app_clone
                    .state::<MultiWvState>()
                    .generations
                    .lock()
                    .ok()
                    .and_then(|g| g.get(&label_clone).copied())
                    == Some(gen_id);
                if still_same {
                    if let Some(w) = app_clone.get_webview_window(&label_clone) {
                        let _ = w.close();
                    }
                }
            });
        }
    }

    Ok(())
}

#[tauri::command]
async fn host_wv_show(app: AppHandle, id: String) -> Result<(), String> {
    let label = wv_label(&id)?;
    let win = app.get_webview_window(&label).ok_or_else(|| "webview not found".to_string())?;
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
async fn host_wv_hide(app: AppHandle, id: String) -> Result<(), String> {
    let label = wv_label(&id)?;
    let win = app.get_webview_window(&label).ok_or_else(|| "webview not found".to_string())?;
    win.hide().map_err(|e| e.to_string())
}

#[tauri::command]
async fn host_wv_close(
    app: AppHandle,
    state: tauri::State<'_, MultiWvState>,
    id: String,
) -> Result<(), String> {
    let label = wv_label(&id)?;
    if let Ok(mut guard) = state.generations.lock() {
        guard.remove(&label);
    }
    if let Some(win) = app.get_webview_window(&label) {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn host_wv_inject_script(app: AppHandle, id: String, code: String) -> Result<(), String> {
    let label = wv_label(&id)?;
    let win = app.get_webview_window(&label).ok_or_else(|| "webview not found".to_string())?;
    win.eval(&code).map_err(|e| e.to_string())
}

#[tauri::command]
async fn host_wv_post_message(app: AppHandle, id: String, payload: String) -> Result<(), String> {
    let label = wv_label(&id)?;
    let win = app.get_webview_window(&label).ok_or_else(|| "webview not found".to_string())?;
    let encoded = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let script = format!(
        "window.dispatchEvent(new CustomEvent('host-webview-message', {{ detail: {encoded} }}));"
    );
    win.eval(&script).map_err(|e| e.to_string())
}

#[tauri::command]
async fn host_wv_emit_host(app: AppHandle, id: String, payload: String) -> Result<(), String> {
    let _ = wv_label(&id)?;
    app.emit("pureluker://wv-message", MultiWvMessageEvent { id, payload })
        .map_err(|e| e.to_string())
}

#[derive(Debug, Serialize)]
pub struct UnifiedShellSnapshot {
    pub unified: bool,
    pub desktop: bool,
    pub platform: &'static str,
    pub portable_mode: bool,
    pub safe_mode: bool,
    pub config_dir: String,
    pub config: ShellConfig,
    pub status: ShellServerStatus,
    pub lan_ips: Vec<String>,
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

fn apply_desktop_runtime_prefs(app: &AppHandle, cfg: &ShellConfig) {
    #[cfg(not(mobile))]
    {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_zoom(cfg.webview_zoom);
        }
        use tauri_plugin_autostart::ManagerExt;
        let autostart = app.autolaunch();
        if cfg.auto_start {
            let _ = autostart.enable();
        } else {
            let _ = autostart.disable();
        }
    }
    #[cfg(mobile)]
    {
        let _ = (app, cfg);
    }
}

fn build_snapshot(app: &AppHandle, state: &UnifiedShellState, config: ShellConfig, status: ShellServerStatus) -> UnifiedShellSnapshot {
    UnifiedShellSnapshot {
        unified: true,
        desktop: !cfg!(mobile),
        platform: current_platform(),
        portable_mode: is_portable_mode(),
        safe_mode: state.safe_mode.load(Ordering::SeqCst),
        config_dir: config_dir(app).to_string_lossy().to_string(),
        config,
        status,
        lan_ips: detect_lan_ipv4s(),
    }
}

#[tauri::command]
async fn desktop_shell_get_state(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
) -> Result<UnifiedShellSnapshot, String> {
    let config = state.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    let status = state.status.lock().map_err(|_| "status lock poisoned".to_string())?.clone();
    Ok(build_snapshot(&app, &state, config, status))
}

#[tauri::command]
async fn desktop_shell_update_config(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
    config: ShellConfig,
) -> Result<UnifiedShellSnapshot, String> {
    let normalized = config.normalized();
    if normalized.lan_cors_proxy_enabled && normalized.listen_lan && !normalized.has_lan_security_gate() {
        return Err("局域网模式下开启 CORS 反代必须至少开启 Basic Auth 或 IP 白名单之一".into());
    }
    save_config(&app, &normalized)?;
    apply_desktop_runtime_prefs(&app, &normalized);
    let status = state.apply_and_restart(&app, normalized.clone());
    Ok(build_snapshot(&app, &state, normalized, status))
}

#[tauri::command]
async fn desktop_shell_restart_server(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
) -> Result<UnifiedShellSnapshot, String> {
    let cfg = state.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    let status = state.apply_and_restart(&app, cfg.clone());
    Ok(build_snapshot(&app, &state, cfg, status))
}

#[tauri::command]
async fn desktop_shell_open_external(url: String) -> Result<(), String> {
    let parsed = url.parse::<tauri::Url>().map_err(|e| format!("invalid url: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http/https urls are permitted".into());
    }
    #[cfg(not(mobile))]
    {
        return open::that(parsed.as_str()).map_err(|e| format!("failed to open external url: {e}"));
    }
    #[cfg(mobile)]
    {
        Err("external browser open on mobile is handled via clipboard/window.open".into())
    }
}

#[tauri::command]
async fn desktop_shell_get_lan_ips() -> Result<Vec<String>, String> {
    Ok(detect_lan_ipv4s())
}

#[tauri::command]
async fn desktop_shell_get_logs(
    state: tauri::State<'_, UnifiedShellState>,
) -> Result<Vec<ShellLogEntry>, String> {
    Ok(state.get_logs())
}

#[tauri::command]
async fn desktop_shell_clear_logs(
    state: tauri::State<'_, UnifiedShellState>,
) -> Result<(), String> {
    state.clear_logs();
    Ok(())
}

#[tauri::command]
async fn desktop_shell_allow_outbound_host(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
    host: String,
) -> Result<Vec<String>, String> {
    let clean = host.trim().to_ascii_lowercase();
    if clean.is_empty() {
        return Err("host cannot be empty".into());
    }
    let mut cfg = state.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    if !cfg.allowed_outbound_hosts.contains(&clean) {
        cfg.allowed_outbound_hosts.push(clean.clone());
    }
    cfg = cfg.normalized();
    save_config(&app, &cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    state.log("info", format!("Allowed outbound endpoint host: {clean}"));
    Ok(cfg.allowed_outbound_hosts)
}

#[tauri::command]
async fn desktop_shell_set_zoom(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
    zoom: f64,
) -> Result<f64, String> {
    let clamped = if zoom.is_finite() { zoom.clamp(0.5, 2.5) } else { 1.0 };
    let mut cfg = state.config.lock().map_err(|_| "config lock poisoned".to_string())?.clone();
    cfg.webview_zoom = clamped;
    save_config(&app, &cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg.clone();
    }
    #[cfg(not(mobile))]
    {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_zoom(clamped);
        }
    }
    Ok(clamped)
}

#[tauri::command]
async fn desktop_shell_switch_engine(
    app: AppHandle,
    state: tauri::State<'_, UnifiedShellState>,
    engine: String,
) -> Result<String, String> {
    let normalized = state.set_active_engine(&engine)?;
    let mut cfg = load_config(&app);
    cfg.active_engine = normalized.clone();
    save_config(&app, &cfg)?;
    Ok(normalized)
}

#[tauri::command]
async fn desktop_shell_get_ca_cert_pem(app: AppHandle) -> Result<String, String> {
    read_ca_cert_pem(&app)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(MultiWvState::default())
        .manage(UnifiedShellState::default());

    #[cfg(not(mobile))]
    let builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        None,
    ));

    let builder = builder.setup(|app| {
        let handle = app.handle();
        let safe_mode = record_launch_and_check_safe_mode(handle);
        let cfg = apply_cli_overrides(load_config(handle));
        let state = handle.state::<UnifiedShellState>();
        state.safe_mode.store(safe_mode, Ordering::SeqCst);
        if safe_mode {
            state.log("warn", "Safe Mode activated (rapid crash loop or --safe-mode flag)");
        }
        let _ = state.apply_and_restart(handle, cfg.clone());
        apply_desktop_runtime_prefs(handle, &cfg);
        #[cfg(not(mobile))]
        {
            let _ = desktop_tray::setup_tray(handle);
            desktop_tray::restore_window_state(handle, cfg.start_minimized);
        }
        Ok(())
    });

    #[cfg(not(mobile))]
    let builder = builder.on_window_event(|window, event| {
        desktop_tray::handle_window_event(window, event);
    });

    builder
        .invoke_handler(tauri::generate_handler![
            pureluker_http_forward,
            pureluker_sse_forward,
            host_wv_open,
            host_wv_show,
            host_wv_hide,
            host_wv_close,
            host_wv_inject_script,
            host_wv_post_message,
            host_wv_emit_host,
            desktop_shell_get_state,
            desktop_shell_update_config,
            desktop_shell_restart_server,
            desktop_shell_open_external,
            desktop_shell_get_lan_ips,
            desktop_shell_get_logs,
            desktop_shell_clear_logs,
            desktop_shell_allow_outbound_host,
            desktop_shell_set_zoom,
            desktop_shell_get_ca_cert_pem,
            desktop_shell_switch_engine
        ])
        .run(tauri::generate_context!())
        .expect("error while running PureLuker");
}
