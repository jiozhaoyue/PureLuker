use crate::shell_config::{
    certs_dir, detect_lan_ipv4s, ensure_parent_dir, ShellConfig, PORT_PROBE_COUNT,
};
use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, KeyPair};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use serde::Serialize;
use std::collections::VecDeque;
use std::fs;
use std::io::{BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const MAX_LOG_ENTRIES: usize = 200;

#[derive(Debug, Clone, Serialize)]
pub struct ShellLogEntry {
    pub ts_ms: u64,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct ShellServerStatus {
    pub running: bool,
    pub host: String,
    pub requested_port: u16,
    pub active_port: u16,
    pub https: bool,
    pub https_mode: String,
    pub basic_auth_active: bool,
    pub whitelist_active: bool,
    pub lan_cors_proxy_active: bool,
    pub local_url: String,
    pub lan_urls: Vec<String>,
    pub ca_cert_url: String,
    pub cert_path: String,
    pub ca_cert_path: String,
    pub last_error: Option<String>,
}

struct RunningHandle {
    stop_flag: Arc<AtomicBool>,
    wake_addr: SocketAddr,
}

#[derive(Default)]
pub struct UnifiedShellState {
    pub config: Mutex<ShellConfig>,
    pub status: Mutex<ShellServerStatus>,
    running: Mutex<Option<RunningHandle>>,
    pub logs: Arc<Mutex<VecDeque<ShellLogEntry>>>,
    pub safe_mode: AtomicBool,
    pub quitting: AtomicBool,
    pub active_engine: Arc<std::sync::RwLock<String>>,
}

pub fn push_log(logs: &Arc<Mutex<VecDeque<ShellLogEntry>>>, level: &str, message: impl Into<String>) {
    let ts_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if let Ok(mut guard) = logs.lock() {
        guard.push_back(ShellLogEntry {
            ts_ms,
            level: level.to_string(),
            message: message.into(),
        });
        while guard.len() > MAX_LOG_ENTRIES {
            guard.pop_front();
        }
    }
}

impl UnifiedShellState {
    pub fn log(&self, level: &str, message: impl Into<String>) {
        push_log(&self.logs, level, message);
    }

    pub fn get_logs(&self) -> Vec<ShellLogEntry> {
        self.logs
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn set_active_engine(&self, engine: &str) -> Result<String, String> {
        let normalized = match engine.trim().to_ascii_lowercase().as_str() {
            "luker" => "luker",
            "sillytavern" | "st" | "puretavern" => "sillytavern",
            other => return Err(format!("Unsupported engine: {other}")),
        };
        if let Ok(mut guard) = self.active_engine.write() {
            *guard = normalized.to_string();
        }
        Ok(normalized.to_string())
    }

    #[allow(dead_code)]
    pub fn get_active_engine(&self) -> String {
        self.active_engine
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "luker".to_string())
    }

    pub fn clear_logs(&self) {
        if let Ok(mut g) = self.logs.lock() {
            g.clear();
        }
    }

    pub fn stop_server(&self) {
        if let Ok(mut guard) = self.running.lock() {
            if let Some(handle) = guard.take() {
                handle.stop_flag.store(true, Ordering::SeqCst);
                let _ = TcpStream::connect_timeout(&handle.wake_addr, Duration::from_millis(150));
                self.log("info", "Embedded shell server stopped");
            }
        }
        if let Ok(mut st) = self.status.lock() {
            st.running = false;
        }
    }

    pub fn apply_and_restart(&self, app: &AppHandle, cfg: ShellConfig) -> ShellServerStatus {
        let cfg = cfg.normalized();
        self.stop_server();
        if let Ok(mut c) = self.config.lock() {
            *c = cfg.clone();
        }

        if !cfg.server_enabled {
            let st = ShellServerStatus {
                running: false,
                host: cfg.bind_host().to_string(),
                requested_port: cfg.port,
                active_port: 0,
                https: cfg.https_enabled,
                https_mode: cfg.https_mode.clone(),
                basic_auth_active: cfg.basic_auth_enabled && !cfg.basic_auth_username.is_empty(),
                whitelist_active: cfg.whitelist_enabled,
                lan_cors_proxy_active: false,
                local_url: String::new(),
                lan_urls: Vec::new(),
                ca_cert_url: String::new(),
                cert_path: String::new(),
                ca_cert_path: String::new(),
                last_error: None,
            };
            if let Ok(mut s) = self.status.lock() {
                *s = st.clone();
            }
            return st;
        }

        let _ = self.set_active_engine(&cfg.active_engine);
        match start_listener(app, &cfg, Arc::clone(&self.logs), Arc::clone(&self.active_engine)) {
            Ok((handle, st)) => {
                self.log(
                    "info",
                    format!(
                        "Embedded server listening on {} (LAN={}, HTTPS={}, CORSProxy={})",
                        st.local_url, cfg.listen_lan, st.https, st.lan_cors_proxy_active
                    ),
                );
                if let Ok(mut r) = self.running.lock() {
                    *r = Some(handle);
                }
                if let Ok(mut s) = self.status.lock() {
                    *s = st.clone();
                }
                st
            }
            Err(err) => {
                self.log("error", format!("Embedded server failed to start: {err}"));
                let st = ShellServerStatus {
                    running: false,
                    host: cfg.bind_host().to_string(),
                    requested_port: cfg.port,
                    active_port: 0,
                    https: cfg.https_enabled,
                    https_mode: cfg.https_mode.clone(),
                    basic_auth_active: cfg.basic_auth_enabled && !cfg.basic_auth_username.is_empty(),
                    whitelist_active: cfg.whitelist_enabled,
                    lan_cors_proxy_active: false,
                    local_url: String::new(),
                    lan_urls: Vec::new(),
                    ca_cert_url: String::new(),
                    cert_path: String::new(),
                    ca_cert_path: String::new(),
                    last_error: Some(err),
                };
                if let Ok(mut s) = self.status.lock() {
                    *s = st.clone();
                }
                st
            }
        }
    }
}

#[derive(Clone)]
struct SecurityPolicy {
    basic_auth_expected: Option<String>,
    whitelist_enabled: bool,
    whitelist_ips: Vec<String>,
    listen_lan: bool,
    lan_cors_proxy_enabled: bool,
    allow_private_upstream: bool,
    upstream_proxy_url: String,
    accept_invalid_certs: bool,
    request_timeout_secs: u64,
    custom_user_agent: String,
}

impl SecurityPolicy {
    fn from_config(cfg: &ShellConfig) -> Self {
        let basic_auth_expected = if cfg.basic_auth_enabled && !cfg.basic_auth_username.is_empty() {
            let raw = format!("{}:{}", cfg.basic_auth_username, cfg.basic_auth_password);
            Some(format!("Basic {}", encode_b64(raw.as_bytes())))
        } else {
            None
        };
        Self {
            basic_auth_expected,
            whitelist_enabled: cfg.whitelist_enabled,
            whitelist_ips: cfg.whitelist_ips.clone(),
            listen_lan: cfg.listen_lan,
            lan_cors_proxy_enabled: cfg.lan_cors_proxy_enabled,
            allow_private_upstream: cfg.allow_private_upstream,
            upstream_proxy_url: cfg.upstream_proxy_url.clone(),
            accept_invalid_certs: cfg.accept_invalid_certs,
            request_timeout_secs: cfg.request_timeout_secs,
            custom_user_agent: cfg.custom_user_agent.clone(),
        }
    }

    fn has_lan_gate(&self) -> bool {
        self.basic_auth_expected.is_some() || self.whitelist_enabled
    }

    fn is_ip_allowed(&self, peer_ip: IpAddr) -> bool {
        if !self.whitelist_enabled {
            return true;
        }
        if peer_ip.is_loopback() {
            return true;
        }
        let s = peer_ip.to_string();
        self.whitelist_ips.iter().any(|rule| {
            if rule == "*" {
                true
            } else if rule.ends_with('.') || rule.ends_with(':') {
                s.starts_with(rule)
            } else {
                s == *rule
            }
        })
    }
}

fn encode_b64(input: &[u8]) -> String {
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

pub fn ca_cert_file_path(app: &AppHandle) -> PathBuf {
    certs_dir(app).join("pureluker-ca.crt")
}

pub fn read_ca_cert_pem(app: &AppHandle) -> Result<String, String> {
    let ca_path = ca_cert_file_path(app);
    if !ca_path.is_file() {
        let _ = ensure_root_ca_and_leaf(app, None)?;
    }
    fs::read_to_string(&ca_path).map_err(|e| format!("failed to read Root CA cert: {e}"))
}

/// Ensures a persistent 10-year Root CA exists and signs/reissues the leaf certificate
/// whenever the host LAN IP set changes, so phones/desktops never need to re-import the CA.
fn ensure_root_ca_and_leaf(
    app: &AppHandle,
    logs: Option<&Arc<Mutex<VecDeque<ShellLogEntry>>>>,
) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let dir = certs_dir(app);
    let ca_cert_path = dir.join("pureluker-ca.crt");
    let ca_key_path = dir.join("pureluker-ca.key");
    let leaf_cert_path = dir.join("leaf-cert.pem");
    let leaf_key_path = dir.join("leaf-key.pem");
    let sans_path = dir.join("leaf-sans.txt");
    ensure_parent_dir(&ca_cert_path)?;

    let mut sans = vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
        "::1".to_string(),
    ];
    for ip in detect_lan_ipv4s() {
        if !sans.contains(&ip) {
            sans.push(ip);
        }
    }
    let sans_sig = sans.join(",");

    let ca_exists = ca_cert_path.is_file() && ca_key_path.is_file();
    let leaf_up_to_date = ca_exists
        && leaf_cert_path.is_file()
        && leaf_key_path.is_file()
        && fs::read_to_string(&sans_path).map(|s| s.trim() == sans_sig).unwrap_or(false);

    if leaf_up_to_date {
        return Ok((leaf_cert_path, leaf_key_path, ca_cert_path));
    }

    let (ca_cert, ca_key, ca_pem) = if ca_exists {
        let ca_key_pem = fs::read_to_string(&ca_key_path)
            .map_err(|e| format!("failed to read Root CA key: {e}"))?;
        let ca_key = KeyPair::from_pem(&ca_key_pem)
            .map_err(|e| format!("failed to parse Root CA key: {e}"))?;
        let mut ca_params = CertificateParams::default();
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        ca_params
            .distinguished_name
            .push(DnType::CommonName, "PureLuker Local Root CA");
        ca_params
            .distinguished_name
            .push(DnType::OrganizationName, "PureLuker");
        let ca_cert = ca_params
            .self_signed(&ca_key)
            .map_err(|e| format!("failed to reconstruct Root CA: {e}"))?;
        let ca_pem = fs::read_to_string(&ca_cert_path).unwrap_or_else(|_| ca_cert.pem());
        (ca_cert, ca_key, ca_pem)
    } else {
        let ca_key = KeyPair::generate().map_err(|e| format!("failed to generate Root CA key: {e}"))?;
        let mut ca_params = CertificateParams::default();
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        ca_params
            .distinguished_name
            .push(DnType::CommonName, "PureLuker Local Root CA");
        ca_params
            .distinguished_name
            .push(DnType::OrganizationName, "PureLuker");
        ca_params.not_after = rcgen::date_time_ymd(2036, 12, 31);
        let ca_cert = ca_params
            .self_signed(&ca_key)
            .map_err(|e| format!("failed to generate Root CA cert: {e}"))?;
        let ca_pem = ca_cert.pem();
        fs::write(&ca_cert_path, &ca_pem)
            .map_err(|e| format!("failed to write Root CA cert: {e}"))?;
        fs::write(&ca_key_path, ca_key.serialize_pem())
            .map_err(|e| format!("failed to write Root CA key: {e}"))?;
        if let Some(l) = logs {
            push_log(l, "info", "Generated persistent 10-year PureLuker Root CA");
        }
        (ca_cert, ca_key, ca_pem)
    };

    let leaf_key = KeyPair::generate().map_err(|e| format!("failed to generate leaf key: {e}"))?;
    let mut leaf_params = CertificateParams::new(sans)
        .map_err(|e| format!("failed to build leaf SAN params: {e}"))?;
    leaf_params
        .distinguished_name
        .push(DnType::CommonName, "PureLuker Local Server");
    leaf_params.not_after = rcgen::date_time_ymd(2036, 12, 31);
    let leaf_cert = leaf_params
        .signed_by(&leaf_key, &ca_cert, &ca_key)
        .map_err(|e| format!("failed to sign leaf cert with Root CA: {e}"))?;

    let fullchain = format!("{}\n{}", leaf_cert.pem(), ca_pem);
    fs::write(&leaf_cert_path, fullchain)
        .map_err(|e| format!("failed to write leaf cert: {e}"))?;
    fs::write(&leaf_key_path, leaf_key.serialize_pem())
        .map_err(|e| format!("failed to write leaf key: {e}"))?;
    let _ = fs::write(&sans_path, &sans_sig);
    if let Some(l) = logs {
        push_log(l, "info", format!("Issued TLS leaf cert for SANs: {sans_sig}"));
    }

    Ok((leaf_cert_path, leaf_key_path, ca_cert_path))
}

fn build_tls_config(
    app: &AppHandle,
    cfg: &ShellConfig,
    logs: &Arc<Mutex<VecDeque<ShellLogEntry>>>,
) -> Result<(Arc<ServerConfig>, String, String), String> {
    let (cert_path, key_path, ca_path) = if cfg.https_mode == "custom" {
        if cfg.ssl_cert_path.is_empty() || cfg.ssl_key_path.is_empty() {
            return Err("custom HTTPS mode requires both cert and key file paths".into());
        }
        (
            PathBuf::from(&cfg.ssl_cert_path),
            PathBuf::from(&cfg.ssl_key_path),
            ca_cert_file_path(app),
        )
    } else {
        ensure_root_ca_and_leaf(app, Some(logs))?
    };

    let cert_file = fs::File::open(&cert_path)
        .map_err(|e| format!("cannot open TLS cert '{}': {e}", cert_path.display()))?;
    let mut cert_reader = BufReader::new(cert_file);
    let certs: Vec<CertificateDer<'static>> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("invalid PEM certificate: {e}"))?;
    if certs.is_empty() {
        return Err(format!("no certificate found in '{}'", cert_path.display()));
    }

    let key_file = fs::File::open(&key_path)
        .map_err(|e| format!("cannot open TLS private key '{}': {e}", key_path.display()))?;
    let mut key_reader = BufReader::new(key_file);
    let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut key_reader)
        .map_err(|e| format!("invalid PEM private key: {e}"))?
        .ok_or_else(|| format!("no private key found in '{}'", key_path.display()))?;

    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let tls_cfg = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS protocol error: {e}"))?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| format!("TLS configuration error: {e}"))?;

    Ok((
        Arc::new(tls_cfg),
        cert_path.to_string_lossy().to_string(),
        ca_path.to_string_lossy().to_string(),
    ))
}

fn bind_with_probe(host: &str, preferred: u16) -> Result<(TcpListener, u16), String> {
    let max_port = preferred.saturating_add(PORT_PROBE_COUNT.saturating_sub(1));
    let mut last_err = String::new();
    for port in preferred..=max_port {
        if port == 0 {
            continue;
        }
        match TcpListener::bind((host, port)) {
            Ok(listener) => return Ok((listener, port)),
            Err(e) => {
                last_err = e.to_string();
            }
        }
    }
    Err(format!(
        "no free port between {preferred} and {max_port} on {host}: {last_err}"
    ))
}

fn start_listener(
    app: &AppHandle,
    cfg: &ShellConfig,
    logs: Arc<Mutex<VecDeque<ShellLogEntry>>>,
    active_engine: Arc<std::sync::RwLock<String>>,
) -> Result<(RunningHandle, ShellServerStatus), String> {
    let tls_info = if cfg.https_enabled {
        Some(build_tls_config(app, cfg, &logs)?)
    } else {
        None
    };

    let host = cfg.bind_host();
    let (listener, active_port) = bind_with_probe(host, cfg.port)?;
    let wake_addr: SocketAddr = format!("127.0.0.1:{active_port}")
        .parse()
        .map_err(|e| format!("invalid wake addr: {e}"))?;

    let scheme = if cfg.https_enabled { "https" } else { "http" };
    let local_url = format!("{scheme}://127.0.0.1:{active_port}/");
    let ca_cert_url = format!("{scheme}://127.0.0.1:{active_port}/__pureluker_ca.crt");
    let lan_urls = if cfg.listen_lan {
        detect_lan_ipv4s()
            .into_iter()
            .map(|ip| format!("{scheme}://{ip}:{active_port}/"))
            .collect()
    } else {
        Vec::new()
    };
    let cert_path = tls_info.as_ref().map(|(_, p, _)| p.clone()).unwrap_or_default();
    let ca_cert_path_str = tls_info
        .as_ref()
        .map(|(_, _, ca)| ca.clone())
        .unwrap_or_else(|| ca_cert_file_path(app).to_string_lossy().to_string());

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let app_clone = app.clone();
    let tls_cfg = tls_info.map(|(c, _, _)| c);
    let policy = Arc::new(SecurityPolicy::from_config(cfg));
    let basic_auth_active = policy.basic_auth_expected.is_some();
    let whitelist_active = policy.whitelist_enabled;
    let lan_cors_proxy_active =
        cfg.lan_cors_proxy_enabled && (!cfg.listen_lan || cfg.has_lan_security_gate());
    let health_json = serde_json::json!({
        "ok": true,
        "product": app.package_info().name,
        "version": app.package_info().version.to_string(),
        "platform": if cfg!(mobile) { "mobile" } else { "desktop" },
        "https": cfg.https_enabled,
        "host": host,
        "port": active_port,
        "basic_auth": basic_auth_active,
        "whitelist": whitelist_active,
        "lan_cors_proxy": lan_cors_proxy_active,
    })
    .to_string();

    let logs_loop = Arc::clone(&logs);
    let engine_loop = Arc::clone(&active_engine);
    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            if stop_clone.load(Ordering::SeqCst) {
                break;
            }
            let stream = match incoming {
                Ok(s) => s,
                Err(_) => continue,
            };
            if stop_clone.load(Ordering::SeqCst) {
                break;
            }
            let peer_ip = stream
                .peer_addr()
                .map(|a| a.ip())
                .unwrap_or(IpAddr::from([127, 0, 0, 1]));
            let app_req = app_clone.clone();
            let tls_req = tls_cfg.clone();
            let health_req = health_json.clone();
            let policy_req = Arc::clone(&policy);
            let logs_req = Arc::clone(&logs_loop);
            let engine_req = Arc::clone(&engine_loop);
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
                if let Some(tls) = tls_req {
                    match rustls::ServerConnection::new(tls) {
                        Ok(conn) => {
                            let mut tls_stream = rustls::StreamOwned::new(conn, stream);
                            handle_http_connection(
                                &mut tls_stream,
                                &app_req,
                                &health_req,
                                peer_ip,
                                &policy_req,
                                &logs_req,
                                &engine_req,
                            );
                        }
                        Err(e) => {
                            push_log(&logs_req, "warn", format!("TLS handshake init failed from {peer_ip}: {e}"));
                        }
                    }
                } else {
                    let mut raw_stream = stream;
                    handle_http_connection(
                        &mut raw_stream,
                        &app_req,
                        &health_req,
                        peer_ip,
                        &policy_req,
                        &logs_req,
                        &engine_req,
                    );
                }
            });
        }
    });

    let status = ShellServerStatus {
        running: true,
        host: host.to_string(),
        requested_port: cfg.port,
        active_port,
        https: cfg.https_enabled,
        https_mode: cfg.https_mode.clone(),
        basic_auth_active,
        whitelist_active,
        lan_cors_proxy_active,
        local_url,
        lan_urls,
        ca_cert_url,
        cert_path,
        ca_cert_path: ca_cert_path_str,
        last_error: None,
    };

    Ok((RunningHandle { stop_flag, wake_addr }, status))
}

fn is_private_or_loopback_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".local") || lower.ends_with(".localhost") {
        return true;
    }
    if let Ok(ip) = lower.trim_matches(|c| c == '[' || c == ']').parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
            }
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
}

type ParsedHttpRequest = (String, String, Vec<(String, String)>, Vec<u8>);

fn read_http_request<S: Read>(stream: &mut S) -> Option<ParsedHttpRequest> {
    let mut raw = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        raw.extend_from_slice(&tmp[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos;
            break;
        }
        if raw.len() > 64 * 1024 {
            return None;
        }
    }
    let head_str = String::from_utf8_lossy(&raw[..header_end]).to_string();
    let mut lines = head_str.lines();
    let first_line = lines.next()?;
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_uppercase();
    let target = parts.next().unwrap_or("/").to_string();

    let mut headers = Vec::new();
    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vt = v.trim().to_string();
            if kl == "content-length" {
                content_length = vt.parse::<usize>().unwrap_or(0).min(16 * 1024 * 1024);
            }
            headers.push((kl, vt));
        }
    }

    let mut body = raw[header_end + 4..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut tmp).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    if body.len() > content_length && content_length > 0 {
        body.truncate(content_length);
    }
    Some((method, target, headers, body))
}

fn handle_http_connection<S: Read + Write>(
    stream: &mut S,
    app: &AppHandle,
    health_json: &str,
    peer_ip: IpAddr,
    policy: &SecurityPolicy,
    logs: &Arc<Mutex<VecDeque<ShellLogEntry>>>,
    active_engine: &Arc<std::sync::RwLock<String>>,
) {
    let (method, raw_target, headers, body) = match read_http_request(stream) {
        Some(r) => r,
        None => return,
    };

    if !policy.is_ip_allowed(peer_ip) {
        push_log(logs, "warn", format!("403 IP whitelist blocked {peer_ip} {method} {raw_target}"));
        write_response(
            stream,
            403,
            "Forbidden",
            "text/plain; charset=utf-8",
            b"Forbidden: client IP is not in whitelist",
            method == "HEAD",
            None,
        );
        return;
    }

    let path_only = raw_target.split('?').next().unwrap_or("/");

    // Allow CA cert download after whitelist check (even before Basic Auth so phones can install CA easily)
    if path_only == "/__pureluker_ca.crt" && (method == "GET" || method == "HEAD") {
        match read_ca_cert_pem(app) {
            Ok(pem) => {
                write_response(
                    stream,
                    200,
                    "OK",
                    "application/x-x509-ca-cert",
                    pem.as_bytes(),
                    method == "HEAD",
                    Some("Content-Disposition: attachment; filename=\"pureluker-root-ca.crt\"\r\n"),
                );
            }
            Err(e) => {
                write_response(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", e.as_bytes(), method == "HEAD", None);
            }
        }
        return;
    }

    // Handle CORS preflight cleanly for /__pureluker_cors
    if path_only == "/__pureluker_cors" && method == "OPTIONS" {
        write_response(
            stream,
            204,
            "No Content",
            "text/plain; charset=utf-8",
            b"",
            true,
            Some("Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS\r\nAccess-Control-Allow-Headers: *\r\n"),
        );
        return;
    }

    if let Some(expected_auth) = &policy.basic_auth_expected {
        let auth_ok = headers
            .iter()
            .any(|(k, v)| k == "authorization" && v == expected_auth);
        if !auth_ok {
            push_log(logs, "warn", format!("401 Basic Auth required from {peer_ip} {method} {path_only}"));
            write_response(
                stream,
                401,
                "Unauthorized",
                "text/plain; charset=utf-8",
                b"Authentication required",
                method == "HEAD",
                Some("WWW-Authenticate: Basic realm=\"PureLuker\"\r\n"),
            );
            return;
        }
    }

    if path_only == "/__pureluker_engine" {
        if method == "GET" || method == "HEAD" {
            let cur = active_engine.read().map(|g| g.clone()).unwrap_or_else(|_| "luker".to_string());
            let payload = format!("{{\"active_engine\":\"{cur}\"}}");
            write_response(stream, 200, "OK", "application/json; charset=utf-8", payload.as_bytes(), method == "HEAD", None);
            return;
        }
        if method == "POST" {
            let parsed: Result<serde_json::Value, _> = serde_json::from_slice(&body);
            let requested = parsed
                .ok()
                .and_then(|v| v.get("engine").and_then(|e| e.as_str()).map(|s| s.to_string()))
                .unwrap_or_default();
            let normalized = match requested.trim().to_ascii_lowercase().as_str() {
                "luker" => Some("luker"),
                "sillytavern" | "st" | "puretavern" => Some("sillytavern"),
                _ => None,
            };
            if let Some(eng) = normalized {
                if let Ok(mut guard) = active_engine.write() {
                    *guard = eng.to_string();
                }
                let payload = format!("{{\"ok\":true,\"active_engine\":\"{eng}\"}}");
                write_response(stream, 200, "OK", "application/json; charset=utf-8", payload.as_bytes(), false, None);
            } else {
                write_response(stream, 400, "Bad Request", "application/json; charset=utf-8", b"{\"ok\":false,\"error\":\"invalid engine\"}", false, None);
            }
            return;
        }
    }

    if path_only == "/__pureluker_cors" {
        handle_lan_cors_proxy(stream, &method, &raw_target, &headers, body, peer_ip, policy, logs);
        return;
    }

    if method != "GET" && method != "HEAD" {
        write_response(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", b"Method Not Allowed", method == "HEAD", None);
        return;
    }

    if path_only == "/__pureluker_health" {
        write_response(
            stream,
            200,
            "OK",
            "application/json; charset=utf-8",
            health_json.as_bytes(),
            method == "HEAD",
            None,
        );
        return;
    }

    let decoded = percent_decode(path_only);
    if decoded.contains("..") || decoded.contains('\0') {
        write_response(stream, 400, "Bad Request", "text/plain; charset=utf-8", b"Invalid path", method == "HEAD", None);
        return;
    }

    let rel = decoded.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };

    let cur_engine = active_engine
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "luker".to_string());
    let asset = resolve_engine_asset(app, &cur_engine, rel);

    match asset {
        Some(a) => {
            let mime = guess_mime(rel, &a.mime_type);
            write_response(stream, 200, "OK", mime, &a.bytes, method == "HEAD", None);
        }
        None => {
            write_response(stream, 404, "Not Found", "text/plain; charset=utf-8", b"Not Found", method == "HEAD", None);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_lan_cors_proxy<S: Read + Write>(
    stream: &mut S,
    method: &str,
    raw_target: &str,
    req_headers: &[(String, String)],
    body: Vec<u8>,
    peer_ip: IpAddr,
    policy: &SecurityPolicy,
    logs: &Arc<Mutex<VecDeque<ShellLogEntry>>>,
) {
    let cors_hdr = "Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: *\r\n";
    if !policy.lan_cors_proxy_enabled {
        write_response(stream, 403, "Forbidden", "text/plain; charset=utf-8", b"LAN CORS proxy is disabled", method == "HEAD", Some(cors_hdr));
        return;
    }
    if policy.listen_lan && !policy.has_lan_gate() {
        push_log(logs, "warn", format!("Blocked /__pureluker_cors from {peer_ip}: LAN mode requires Basic Auth or IP Whitelist"));
        write_response(
            stream,
            403,
            "Forbidden",
            "text/plain; charset=utf-8",
            b"Forbidden: LAN CORS proxy requires Basic Auth or IP Whitelist when LAN is enabled",
            method == "HEAD",
            Some(cors_hdr),
        );
        return;
    }

    let target_url = raw_target
        .split_once('?')
        .and_then(|(_, q)| {
            q.split('&').find_map(|pair| {
                let (k, v) = pair.split_once('=')?;
                if k == "url" { Some(percent_decode(v)) } else { None }
            })
        })
        .unwrap_or_default();

    let parsed = match reqwest::Url::parse(&target_url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => {
            write_response(stream, 400, "Bad Request", "text/plain; charset=utf-8", b"Invalid or missing ?url= parameter", method == "HEAD", Some(cors_hdr));
            return;
        }
    };

    if let Some(host) = parsed.host_str() {
        if is_private_or_loopback_host(host) && !policy.allow_private_upstream {
            push_log(logs, "warn", format!("Blocked private upstream {host} via /__pureluker_cors from {peer_ip}"));
            write_response(
                stream,
                403,
                "Forbidden",
                "text/plain; charset=utf-8",
                b"Forbidden: private/local upstream access is disabled",
                method == "HEAD",
                Some(cors_hdr),
            );
            return;
        }
    }

    let res = tauri::async_runtime::block_on(async {
        let mut b = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(policy.request_timeout_secs))
            .danger_accept_invalid_certs(policy.accept_invalid_certs);
        if !policy.upstream_proxy_url.is_empty() {
            if let Ok(p) = reqwest::Proxy::all(&policy.upstream_proxy_url) {
                b = b.proxy(p);
            }
        }
        let client = b.build().map_err(|e| e.to_string())?;
        let req_method = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut req_builder = client.request(req_method, parsed.clone());
        let mut has_ua = false;
        for (k, v) in req_headers {
            if matches!(k.as_str(), "host" | "authorization" | "content-length" | "connection" | "origin" | "referer") {
                continue;
            }
            if k == "user-agent" {
                has_ua = true;
            }
            if let (Ok(hn), Ok(hv)) = (
                reqwest::header::HeaderName::from_bytes(k.as_bytes()),
                reqwest::header::HeaderValue::from_str(v),
            ) {
                req_builder = req_builder.header(hn, hv);
            }
        }
        if !policy.custom_user_agent.is_empty() {
            if let Ok(hv) = reqwest::header::HeaderValue::from_str(&policy.custom_user_agent) {
                req_builder = req_builder.header(reqwest::header::USER_AGENT, hv);
            }
        } else if !has_ua {
            req_builder = req_builder.header(reqwest::header::USER_AGENT, "PureLuker/0.1");
        }
        if !body.is_empty() && method != "GET" && method != "HEAD" {
            req_builder = req_builder.body(body);
        }
        let resp = req_builder.send().await.map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
        Ok::<(u16, String, Vec<u8>), String>((status, ct, bytes))
    });

    match res {
        Ok((status, ct, bytes)) => {
            push_log(logs, "info", format!("CORS proxy {method} {} -> {status} ({}B)", parsed.host_str().unwrap_or(""), bytes.len()));
            write_response(stream, status, "OK", &ct, &bytes, method == "HEAD", Some(cors_hdr));
        }
        Err(e) => {
            push_log(logs, "error", format!("CORS proxy error for {}: {e}", parsed));
            write_response(stream, 502, "Bad Gateway", "text/plain; charset=utf-8", e.as_bytes(), method == "HEAD", Some(cors_hdr));
        }
    }
}

fn write_response<S: Write>(
    stream: &mut S,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    head_only: bool,
    extra_headers: Option<&str>,
) {
    let extra = extra_headers.unwrap_or("");
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n{extra}\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if !head_only && !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn from_hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn guess_mime<'a>(rel: &str, fallback: &'a str) -> &'a str {
    let lower = rel.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".wasm") {
        "application/wasm"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if !fallback.is_empty() {
        fallback
    } else {
        "application/octet-stream"
    }
}

fn resolve_engine_asset(app: &AppHandle, active_engine: &str, raw_rel: &str) -> Option<tauri::Asset> {
    let (engine, rel) = if let Some(rest) = raw_rel.strip_prefix("__engine/luker/") {
        ("luker", if rest.is_empty() { "index.html" } else { rest })
    } else if let Some(rest) = raw_rel.strip_prefix("__engine/sillytavern/") {
        ("sillytavern", if rest.is_empty() { "index.html" } else { rest })
    } else {
        (active_engine, raw_rel)
    };

    let manifest_key = format!("engines/{engine}/manifest.json");
    if let Some(m_asset) = app.asset_resolver().get(manifest_key) {
        if let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&m_asset.bytes) {
            if let Some(files_map) = parsed.get("files").and_then(|v| v.as_object()) {
                if let Some(mapped) = files_map.get(rel).and_then(|v| v.as_str()) {
                    if let Some(hit) = app.asset_resolver().get(mapped.to_string()) {
                        return Some(hit);
                    }
                }
                if !rel.contains('.') {
                    let html_key = format!("{rel}.html");
                    if let Some(mapped) = files_map.get(&html_key).and_then(|v| v.as_str()) {
                        if let Some(hit) = app.asset_resolver().get(mapped.to_string()) {
                            return Some(hit);
                        }
                    }
                    if let Some(mapped) = files_map.get("index.html").and_then(|v| v.as_str()) {
                        if let Some(hit) = app.asset_resolver().get(mapped.to_string()) {
                            return Some(hit);
                        }
                    }
                }
            }
        }
    }

    app.asset_resolver()
        .get(rel.to_string())
        .or_else(|| {
            if !rel.contains('.') {
                app.asset_resolver()
                    .get(format!("{rel}.html"))
                    .or_else(|| app.asset_resolver().get("index.html".to_string()))
            } else {
                None
            }
        })
}
