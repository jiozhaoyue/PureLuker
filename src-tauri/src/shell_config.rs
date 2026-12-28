use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const DEFAULT_PORT: u16 = 8080;
pub const PORT_PROBE_COUNT: u16 = 50;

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
    // Upstream HTTP/SSE forwarder controls
    pub upstream_proxy_url: String,
    pub accept_invalid_certs: bool,
    pub request_timeout_secs: u64,
    // Desktop-only UX (gracefully ignored on mobile)
    pub close_to_tray: bool,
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
            upstream_proxy_url: String::new(),
            accept_invalid_certs: false,
            request_timeout_secs: 120,
            close_to_tray: cfg!(not(any(target_os = "linux", target_os = "android", target_os = "ios"))),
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
        self.request_timeout_secs = self.request_timeout_secs.clamp(10, 600);
        self.whitelist_ips = self
            .whitelist_ips
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if self.whitelist_ips.is_empty() {
            self.whitelist_ips = vec!["127.0.0.1".to_string(), "::1".to_string()];
        }
        self
    }

    pub fn bind_host(&self) -> &'static str {
        if self.listen_lan {
            "0.0.0.0"
        } else {
            "127.0.0.1"
        }
    }
}

pub fn config_dir(app: &AppHandle) -> PathBuf {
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
