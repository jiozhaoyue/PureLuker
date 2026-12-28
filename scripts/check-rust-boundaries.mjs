import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_TAURI = path.join(ROOT, 'src-tauri');
const CARGO_TOML = path.join(SRC_TAURI, 'Cargo.toml');
const TAURI_CONF = path.join(SRC_TAURI, 'tauri.conf.json');
const LIB_RS = path.join(SRC_TAURI, 'src', 'lib.rs');
const CAP_DEFAULT = path.join(SRC_TAURI, 'capabilities', 'default.json');
const CAP_MULTI_WV = path.join(SRC_TAURI, 'capabilities', 'multi-webview.json');
const PKG_JSON = path.join(ROOT, 'package.json');

// PureLuker's Tauri shell MUST remain a minimal thin WebView transport wrapper.
const FORBIDDEN_DIRECT_CRATES = new Set([
  'tokio',
  'rayon',
  'rusqlite',
  'sqlx',
  'triviumdb',
  'rocksdb',
  'sled',
  'git2',
  'gix',
  'axum',
  'actix-web',
  'warp',
  'rocket',
  'zip',
  'tar',
  'zstd',
  'image',
  'rmcp',
  'openssl',
  'wasmtime',
  'wasmer',
]);

const FORBIDDEN_SOURCE_PATTERNS = [
  ['process spawn (std::process::Command)', /\bstd::process::Command\b|\bCommand::new\b/],
  ['host filesystem IO (std::fs)', /\bstd::fs::/],
  ['raw TCP listener (std::net::TcpListener)', /\bstd::net::TcpListener\b/],
  ['native OpenSSL linkage (openssl::)', /\bopenssl::/],
  ['hardcoded backend business route (/api/chats|characters|worlds)', /\/api\/(?:chats|characters|worlds|settings)\b/],
];

const failures = [];

function parseDependencyNamesFromCargoToml(tomlText) {
  const deps = new Set();
  let inDepSection = false;
  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const sec = secMatch[1].trim();
      inDepSection = /^(?:dev-|build-)?dependencies$|^target\.[^.]+\.(?:dev-|build-)?dependencies$/.test(sec);
      continue;
    }
    if (!inDepSection) continue;
    const keyMatch = line.match(/^([A-Za-z0-9_-]+)\s*=/);
    if (keyMatch) deps.add(keyMatch[1]);
  }
  return deps;
}

function parsePackageVersion(tomlText) {
  let inPkg = false;
  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      inPkg = line === '[package]';
      continue;
    }
    if (!inPkg) continue;
    const m = line.match(/^version\s*=\s*"([^"]+)"$/);
    if (m) return m[1];
  }
  return null;
}

function toPermissionName(commandName) {
  return `allow-${commandName.replace(/_/g, '-')}`;
}

function checkCargoDependenciesAndVersion() {
  const pkg = JSON.parse(fs.readFileSync(PKG_JSON, 'utf8'));
  const cargoText = fs.readFileSync(CARGO_TOML, 'utf8');
  const tauriConf = JSON.parse(fs.readFileSync(TAURI_CONF, 'utf8'));

  const cargoVer = parsePackageVersion(cargoText);
  if (cargoVer !== pkg.version) {
    failures.push(`src-tauri/Cargo.toml version (${cargoVer}) != package.json (${pkg.version})`);
  }
  if (tauriConf.version !== pkg.version) {
    failures.push(`src-tauri/tauri.conf.json version (${tauriConf.version}) != package.json (${pkg.version})`);
  }

  const deps = parseDependencyNamesFromCargoToml(cargoText);
  for (const banned of FORBIDDEN_DIRECT_CRATES) {
    if (deps.has(banned)) {
      failures.push(`Forbidden heavy/backend crate "${banned}" declared directly in src-tauri/Cargo.toml`);
    }
  }
  console.log(`[rust-boundaries] Cargo direct deps (${deps.size}): ${[...deps].sort().join(', ')}`);
}

// Desktop-only static/TLS server & shell config modules may use std::fs and std::net::TcpListener
// strictly for serving bundled assets and persisting shell-config.json / TLS PEM certs.
const DESKTOP_SHELL_IO_FILES = new Set(['shell_config.rs', 'shell_server.rs']);

function checkRustSourceRules() {
  const rsDir = path.join(SRC_TAURI, 'src');
  for (const file of fs.readdirSync(rsDir)) {
    if (!file.endsWith('.rs')) continue;
    const full = path.join(rsDir, file);
    const text = fs.readFileSync(full, 'utf8');
    const stripped = text.replace(/\/\/.*$/gm, '');
    for (const [label, re] of FORBIDDEN_SOURCE_PATTERNS) {
      if (
        DESKTOP_SHELL_IO_FILES.has(file) &&
        (label.startsWith('host filesystem IO') || label.startsWith('raw TCP listener'))
      ) {
        continue;
      }
      if (re.test(stripped)) {
        failures.push(`src-tauri/src/${file} violates thin-shell boundary: ${label}`);
      }
    }
  }
}

function checkCommandCapabilityParity() {
  const libText = fs.readFileSync(LIB_RS, 'utf8');
  const commandMatches = [...libText.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(/g)];
  const declaredCommands = new Set(commandMatches.map((m) => m[1]));

  const handlerMatch = libText.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
  if (!handlerMatch) {
    failures.push('src-tauri/src/lib.rs missing tauri::generate_handler![...]');
    return;
  }
  const registeredCommands = new Set(
    handlerMatch[1]
      .split(',')
      .map((s) => s.replace(/\/\/.*$/gm, '').trim())
      .filter(Boolean),
  );

  for (const cmd of declaredCommands) {
    if (!registeredCommands.has(cmd)) {
      failures.push(`#[tauri::command] "${cmd}" is not registered in generate_handler![]`);
    }
  }
  for (const cmd of registeredCommands) {
    if (!declaredCommands.has(cmd)) {
      failures.push(`generate_handler![] registers "${cmd}" which lacks #[tauri::command]`);
    }
  }

  const defaultCap = JSON.parse(fs.readFileSync(CAP_DEFAULT, 'utf8'));
  const defaultAllowPerms = new Set((defaultCap.permissions || []).filter((p) => p.startsWith('allow-')));
  const expectedPerms = new Set([...declaredCommands].map(toPermissionName));

  for (const perm of expectedPerms) {
    if (!defaultAllowPerms.has(perm)) {
      failures.push(`capabilities/default.json missing permission "${perm}" for declared command`);
    }
  }
  for (const perm of defaultAllowPerms) {
    if (!expectedPerms.has(perm)) {
      failures.push(`capabilities/default.json grants dangling permission "${perm}" with no matching command`);
    }
  }

  const multiCap = JSON.parse(fs.readFileSync(CAP_MULTI_WV, 'utf8'));
  const multiPerms = multiCap.permissions || [];
  if (multiPerms.length !== 1 || multiPerms[0] !== 'allow-host-wv-emit-host') {
    failures.push(
      `capabilities/multi-webview.json must permit ONLY ["allow-host-wv-emit-host"], got ${JSON.stringify(multiPerms)}`,
    );
  }
  console.log(`[rust-boundaries] Verified ${declaredCommands.size} Tauri commands <-> capabilities parity.`);
}

checkCargoDependenciesAndVersion();
checkRustSourceRules();
checkCommandCapabilityParity();

if (failures.length > 0) {
  console.error(`[rust-boundaries] FAILED:\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log('[rust-boundaries] PASSED: thin shell deps, zero backend/FS/process leakage, version & capability parity verified.');
