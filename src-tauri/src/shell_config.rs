use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub const DEFAULT_PORT: u16 = 8080;
pub const PORT_PROBE_COUNT: u16 = 50;

static CUSTOM_CONFIG_DIR_CLI: OnceLock<Option<PathBuf>> = OnceLock::new();
static SAFE_MODE_CLI: OnceLock<bool> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ShellConfig {
    // Local HTTP/HTTPS static server (unified across Desktop, Android, iOS)
    pub server_enabled: bool,
    pub port: u16,
    pub listen_lan: bool,
    pub https_enabled: bool,
    /// "self-signed" | "custom"
    pub https_mode: String,
    pub ssl_cert_path: String,
    pub ssl_key_path: String,
    // Network security gates for the embedded server
    pub basic_auth_enabled: bool,
    pub basic_auth_username: String,
    pub basic_auth_password: String,
    pub whitelist_enabled: bool,
    pub whitelist_ips: Vec<String>,
    // Gated LAN CORS reverse proxy (/__pureluker_cors)
    pub lan_cors_proxy_enabled: bool,
    pub allow_private_upstream: bool,
    // Upstream HTTP/SSE forwarder controls
    pub upstream_proxy_url: String,
    pub accept_invalid_certs: bool,
    pub request_timeout_secs: u64,
    pub custom_user_agent: String,
    // TT-style outbound endpoint authorization gate
    pub endpoint_guard_enabled: bool,
    pub allowed_outbound_hosts: Vec<String>,
    // Unified UI & keep-alive controls
    pub webview_zoom: f64,
    pub wake_lock_enabled: bool,
    pub open_external_links_in_browser: bool,
    // Desktop-only UX (gracefully ignored on mobile)
    pub close_to_tray: bool,
    pub auto_start: bool,
    pub start_minimized: bool,
    /// Active frontend/backend engine: "luker" | "sillytavern"
    pub active_engine: String,
}

impl Default for ShellConfig {
    fn default() -> Self {
        Self {
            server_enabled: true,
            port: DEFAULT_PORT,
            listen_lan: false,
            https_enabled: false,
            https_mode: "self-signed".to_string(),
            ssl_cert_path: String::new(),
            ssl_key_path: String::new(),
            basic_auth_enabled: false,
            basic_auth_username: String::new(),
            basic_auth_password: String::new(),
            whitelist_enabled: false,
            whitelist_ips: vec!["127.0.0.1".to_string(), "::1".to_string()],
            lan_cors_proxy_enabled: false,
            allow_private_upstream: false,
            upstream_proxy_url: String::new(),
            accept_invalid_certs: false,
            request_timeout_secs: 120,
            custom_user_agent: String::new(),
            endpoint_guard_enabled: false,
            allowed_outbound_hosts: Vec::new(),
            webview_zoom: 1.0,
            wake_lock_enabled: false,
            open_external_links_in_browser: true,
            close_to_tray: cfg!(not(any(target_os = "linux", target_os = "android", target_os = "ios"))),
            auto_start: false,
            start_minimized: false,
            active_engine: "luker".to_string(),
        }
    }
}

impl ShellConfig {
    pub fn normalized(mut self) -> Self {
        if self.port == 0 {
            self.port = DEFAULT_PORT;
        }
        if self.https_mode != "custom" {
            self.https_mode = "self-signed".to_string();
        }
        self.ssl_cert_path = self.ssl_cert_path.trim().to_string();
        self.ssl_key_path = self.ssl_key_path.trim().to_string();
        self.basic_auth_username = self.basic_auth_username.trim().to_string();
        self.upstream_proxy_url = self.upstream_proxy_url.trim().to_string();
        self.custom_user_agent = self.custom_user_agent.trim().to_string();
        self.request_timeout_secs = self.request_timeout_secs.clamp(10, 600);
        if !self.webview_zoom.is_finite() {
            self.webview_zoom = 1.0;
        }
        self.webview_zoom = self.webview_zoom.clamp(0.5, 2.5);
        self.whitelist_ips = self
            .whitelist_ips
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if self.whitelist_ips.is_empty() {
            self.whitelist_ips = vec!["127.0.0.1".to_string(), "::1".to_string()];
        }
        self.allowed_outbound_hosts = self
            .allowed_outbound_hosts
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        self.allowed_outbound_hosts.sort();
        self.allowed_outbound_hosts.dedup();
        self
    }

    pub fn bind_host(&self) -> &'static str {
        if self.listen_lan {
            "0.0.0.0"
        } else {
            "127.0.0.1"
        }
    }

    /// True if at least one network-layer access gate (Basic Auth or IP Whitelist) is active.
    pub fn has_lan_security_gate(&self) -> bool {
        (self.basic_auth_enabled && !self.basic_auth_username.is_empty()) || self.whitelist_enabled
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

fn cli_custom_config_dir() -> Option<PathBuf> {
    CUSTOM_CONFIG_DIR_CLI
        .get_or_init(|| {
            let args: Vec<String> = std::env::args().skip(1).collect();
            let mut i = 0;
            while i < args.len() {
                if let Some(val) = args[i].strip_prefix("--config-dir=") {
                    if !val.trim().is_empty() {
                        return Some(PathBuf::from(val.trim()));
                    }
                } else if args[i] == "--config-dir" && i + 1 < args.len() {
                    let val = args[i + 1].trim();
                    if !val.is_empty() {
                        return Some(PathBuf::from(val));
                    }
                }
                i += 1;
            }
            None
        })
        .clone()
}

pub fn cli_safe_mode_requested() -> bool {
    *SAFE_MODE_CLI.get_or_init(|| std::env::args().skip(1).any(|a| a == "--safe-mode"))
}

pub fn detect_portable_dir() -> Option<PathBuf> {
    #[cfg(not(mobile))]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                let flag_file = parent.join("portable.flag");
                let portable_dir = parent.join("portable");
                if flag_file.is_file() || portable_dir.is_dir() {
                    return Some(parent.join("pureluker-portable-data"));
                }
            }
        }
    }
    None
}

pub fn is_portable_mode() -> bool {
    detect_portable_dir().is_some()
}

pub fn config_dir(app: &AppHandle) -> PathBuf {
    if let Some(cli_dir) = cli_custom_config_dir() {
        return cli_dir;
    }
    if let Some(p_dir) = detect_portable_dir() {
        return p_dir;
    }
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("pureluker-shell"))
}

pub fn config_file_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("shell-config.json")
}

pub fn certs_dir(app: &AppHandle) -> PathBuf {
    config_dir(app).join("certs")
}

pub fn window_state_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("window-state.json")
}

pub fn launch_history_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("launch-history.json")
}

/// Records current startup timestamp; triggers TT-style Safe Mode when >= 5 launches occur within 180s.
pub fn record_launch_and_check_safe_mode(app: &AppHandle) -> bool {
    if cli_safe_mode_requested() {
        return true;
    }
    let path = launch_history_path(app);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut timestamps: Vec<u64> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    timestamps.retain(|&t| now.saturating_sub(t) <= 180);
    timestamps.push(now);
    let triggered = timestamps.len() >= 5;
    if triggered {
        timestamps.clear();
    }
    let _ = ensure_parent_dir(&path);
    if let Ok(json) = serde_json::to_string(&timestamps) {
        let _ = fs::write(&path, json);
    }
    triggered
}

pub fn load_window_geometry(app: &AppHandle) -> Option<WindowGeometry> {
    let raw = fs::read_to_string(window_state_path(app)).ok()?;
    serde_json::from_str::<WindowGeometry>(&raw).ok()
}

pub fn save_window_geometry(app: &AppHandle, geom: &WindowGeometry) {
    let path = window_state_path(app);
    let _ = ensure_parent_dir(&path);
    if let Ok(json) = serde_json::to_string_pretty(geom) {
        let _ = fs::write(&path, json);
    }
}

pub fn load_config(app: &AppHandle) -> ShellConfig {
    let path = config_file_path(app);
    let raw = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return ShellConfig::default(),
    };
    serde_json::from_str::<ShellConfig>(&raw)
        .map(|c| c.normalized())
        .unwrap_or_default()
}

pub fn save_config(app: &AppHandle, cfg: &ShellConfig) -> Result<(), String> {
    let path = config_file_path(app);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("failed to create config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("failed to serialize shell config: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("failed to write shell config: {e}"))
}

pub fn apply_cli_overrides(mut cfg: ShellConfig) -> ShellConfig {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "--no-server" {
            cfg.server_enabled = false;
        } else if a == "--lan" {
            cfg.listen_lan = true;
        } else if a == "--https" {
            cfg.https_enabled = true;
        } else if a == "--accept-invalid-certs" {
            cfg.accept_invalid_certs = true;
        } else if a == "--start-minimized" {
            cfg.start_minimized = true;
        } else if let Some(val) = a.strip_prefix("--port=") {
            if let Ok(p) = val.parse::<u16>() {
                if p > 0 {
                    cfg.port = p;
                }
            }
        } else if a == "--port" && i + 1 < args.len() {
            i += 1;
            if let Ok(p) = args[i].parse::<u16>() {
                if p > 0 {
                    cfg.port = p;
                }
            }
        } else if let Some(val) = a.strip_prefix("--host=") {
            cfg.listen_lan = val == "0.0.0.0" || val == "::";
        } else if a == "--host" && i + 1 < args.len() {
            i += 1;
            cfg.listen_lan = args[i] == "0.0.0.0" || args[i] == "::";
        } else if let Some(val) = a.strip_prefix("--cert=") {
            cfg.ssl_cert_path = val.to_string();
            cfg.https_mode = "custom".to_string();
            cfg.https_enabled = true;
        } else if a == "--cert" && i + 1 < args.len() {
            i += 1;
            cfg.ssl_cert_path = args[i].clone();
            cfg.https_mode = "custom".to_string();
            cfg.https_enabled = true;
        } else if let Some(val) = a.strip_prefix("--key=") {
            cfg.ssl_key_path = val.to_string();
            cfg.https_mode = "custom".to_string();
            cfg.https_enabled = true;
        } else if a == "--key" && i + 1 < args.len() {
            i += 1;
            cfg.ssl_key_path = args[i].clone();
            cfg.https_mode = "custom".to_string();
            cfg.https_enabled = true;
        } else if let Some(val) = a.strip_prefix("--basic-auth=") {
            if let Some((u, p)) = val.split_once(':') {
                cfg.basic_auth_enabled = true;
                cfg.basic_auth_username = u.to_string();
                cfg.basic_auth_password = p.to_string();
            }
        } else if let Some(val) = a.strip_prefix("--whitelist=") {
            cfg.whitelist_enabled = true;
            cfg.whitelist_ips = val.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        } else if let Some(val) = a.strip_prefix("--proxy=") {
            cfg.upstream_proxy_url = val.to_string();
        } else if let Some(val) = a.strip_prefix("--zoom=") {
            if let Ok(z) = val.parse::<f64>() {
                cfg.webview_zoom = z;
            }
        } else if let Some(val) = a.strip_prefix("--user-agent=") {
            cfg.custom_user_agent = val.to_string();
        }
        i += 1;
    }
    cfg.normalized()
}

pub fn detect_lan_ipv4s() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(ifaces) = local_ip_address::list_afinet_netifas() {
        for (_name, ip) in ifaces {
            if let std::net::IpAddr::V4(v4) = ip {
                if !v4.is_loopback() && !v4.is_link_local() && !v4.is_unspecified() {
                    let s = v4.to_string();
                    if !ips.contains(&s) {
                        ips.push(s);
                    }
                }
            }
        }
    }
    ips.sort();
    ips
}

pub fn ensure_parent_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("failed to create directory: {e}"))?;
    }
    Ok(())
}
