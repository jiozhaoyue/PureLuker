use crate::shell_config::{
    certs_dir, detect_lan_ipv4s, ensure_parent_dir, ShellConfig, PORT_PROBE_COUNT,
};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use serde::Serialize;
use std::fs;
use std::io::{BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::AppHandle;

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
    pub local_url: String,
    pub lan_urls: Vec<String>,
    pub cert_path: String,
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
    pub quitting: AtomicBool,
}

impl UnifiedShellState {
    pub fn stop_server(&self) {
        if let Ok(mut guard) = self.running.lock() {
            if let Some(handle) = guard.take() {
                handle.stop_flag.store(true, Ordering::SeqCst);
                let _ = TcpStream::connect_timeout(&handle.wake_addr, Duration::from_millis(150));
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
                local_url: String::new(),
                lan_urls: Vec::new(),
                cert_path: String::new(),
                last_error: None,
            };
            if let Ok(mut s) = self.status.lock() {
                *s = st.clone();
            }
            return st;
        }

        match start_listener(app, &cfg) {
            Ok((handle, st)) => {
                if let Ok(mut r) = self.running.lock() {
                    *r = Some(handle);
                }
                if let Ok(mut s) = self.status.lock() {
                    *s = st.clone();
                }
                st
            }
            Err(err) => {
                let st = ShellServerStatus {
                    running: false,
                    host: cfg.bind_host().to_string(),
                    requested_port: cfg.port,
                    active_port: 0,
                    https: cfg.https_enabled,
                    https_mode: cfg.https_mode.clone(),
                    basic_auth_active: cfg.basic_auth_enabled && !cfg.basic_auth_username.is_empty(),
                    whitelist_active: cfg.whitelist_enabled,
                    local_url: String::new(),
                    lan_urls: Vec::new(),
                    cert_path: String::new(),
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
        }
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

fn ensure_self_signed_cert(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let dir = certs_dir(app);
    let cert_path = dir.join("selfsigned-cert.pem");
    let key_path = dir.join("selfsigned-key.pem");
    if cert_path.is_file() && key_path.is_file() {
        return Ok((cert_path, key_path));
    }
    ensure_parent_dir(&cert_path)?;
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
    let certified = rcgen::generate_simple_self_signed(sans)
        .map_err(|e| format!("failed to generate self-signed certificate: {e}"))?;
    fs::write(&cert_path, certified.cert.pem())
        .map_err(|e| format!("failed to write self-signed cert: {e}"))?;
    fs::write(&key_path, certified.key_pair.serialize_pem())
        .map_err(|e| format!("failed to write self-signed key: {e}"))?;
    Ok((cert_path, key_path))
}

fn build_tls_config(app: &AppHandle, cfg: &ShellConfig) -> Result<(Arc<ServerConfig>, String), String> {
    let (cert_path, key_path) = if cfg.https_mode == "custom" {
        if cfg.ssl_cert_path.is_empty() || cfg.ssl_key_path.is_empty() {
            return Err("custom HTTPS mode requires both cert and key file paths".into());
        }
        (PathBuf::from(&cfg.ssl_cert_path), PathBuf::from(&cfg.ssl_key_path))
    } else {
        ensure_self_signed_cert(app)?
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

    Ok((Arc::new(tls_cfg), cert_path.to_string_lossy().to_string()))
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
) -> Result<(RunningHandle, ShellServerStatus), String> {
    let tls_info = if cfg.https_enabled {
        Some(build_tls_config(app, cfg)?)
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
    let lan_urls = if cfg.listen_lan {
        detect_lan_ipv4s()
            .into_iter()
            .map(|ip| format!("{scheme}://{ip}:{active_port}/"))
            .collect()
    } else {
        Vec::new()
    };
    let cert_path = tls_info
        .as_ref()
        .map(|(_, p)| p.clone())
        .unwrap_or_default();

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let app_clone = app.clone();
    let tls_cfg = tls_info.map(|(c, _)| c);
    let policy = Arc::new(SecurityPolicy::from_config(cfg));
    let basic_auth_active = policy.basic_auth_expected.is_some();
    let whitelist_active = policy.whitelist_enabled;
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
    })
    .to_string();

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
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
                if let Some(tls) = tls_req {
                    if let Ok(conn) = rustls::ServerConnection::new(tls) {
                        let mut tls_stream = rustls::StreamOwned::new(conn, stream);
                        handle_http_connection(&mut tls_stream, &app_req, &health_req, peer_ip, &policy_req);
                    }
                } else {
                    let mut raw_stream = stream;
                    handle_http_connection(&mut raw_stream, &app_req, &health_req, peer_ip, &policy_req);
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
        local_url,
        lan_urls,
        cert_path,
        last_error: None,
    };

    Ok((RunningHandle { stop_flag, wake_addr }, status))
}

fn handle_http_connection<S: Read + Write>(
    stream: &mut S,
    app: &AppHandle,
    health_json: &str,
    peer_ip: IpAddr,
    policy: &SecurityPolicy,
) {
    let mut buf = [0u8; 8192];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req_head = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req_head.lines();
    let first_line = match lines.next() {
        Some(l) => l,
        None => return,
    };
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");

    if !policy.is_ip_allowed(peer_ip) {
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

    if let Some(expected_auth) = &policy.basic_auth_expected {
        let mut auth_ok = false;
        for line in lines {
            if line.is_empty() {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("authorization") && v.trim() == expected_auth {
                    auth_ok = true;
                    break;
                }
            }
        }
        if !auth_ok {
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

    if method != "GET" && method != "HEAD" {
        write_response(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", b"Method Not Allowed", method == "HEAD", None);
        return;
    }

    let path_only = raw_target.split('?').next().unwrap_or("/");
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
        write_response(stream, 403, "Forbidden", "text/plain; charset=utf-8", b"Forbidden", method == "HEAD", None);
        return;
    }

    let mut asset_path = decoded.trim_start_matches('/').to_string();
    if asset_path.is_empty() || asset_path.ends_with('/') {
        asset_path.push_str("index.html");
    }

    let resolver = app.asset_resolver();
    let resolved = resolver.get(asset_path.clone()).or_else(|| {
        if !asset_path.contains('.') {
            resolver.get("index.html".to_string())
        } else {
            None
        }
    });

    match resolved {
        Some(asset) => {
            let mime = guess_mime(&asset_path, &asset.mime_type);
            write_response(stream, 200, "OK", mime, &asset.bytes, method == "HEAD", None);
        }
        None => {
            write_response(stream, 404, "Not Found", "text/plain; charset=utf-8", b"Not Found", method == "HEAD", None);
        }
    }
}

fn write_response<S: Write>(
    stream: &mut S,
    code: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    head_only: bool,
    extra_headers: Option<&str>,
) {
    let extra = extra_headers.unwrap_or("");
    let header = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\n{extra}Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if !head_only {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h1), Some(h2)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h1 << 4) | h2);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn guess_mime<'a>(path: &str, fallback: &'a str) -> &'a str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") || lower.ends_with(".cjs") {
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
    } else if lower.ends_with(".ttf") {
        "font/ttf"
    } else if !fallback.is_empty() {
        fallback
    } else {
        "application/octet-stream"
    }
}
