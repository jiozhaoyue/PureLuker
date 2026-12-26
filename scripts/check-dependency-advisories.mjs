import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX_RUST = process.argv.includes('--fix-rust');
const reportIdx = process.argv.indexOf('--report');
const REPORT_PATH =
  reportIdx !== -1 && process.argv[reportIdx + 1]
    ? path.resolve(process.argv[reportIdx + 1])
    : null;

function runNpmAudit() {
  const args = ['audit', '--omit=dev', '--audit-level=high', '--json'];
  if (!process.env.NPM_AUDIT_USE_DEFAULT_REGISTRY) {
    args.push('--registry=https://registry.npmjs.org');
  }
  const res = spawnSync('npm', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || '{}');
  } catch {
    return { ok: false, error: res.stderr?.trim() || 'Failed to parse npm audit JSON', items: [] };
  }
  if (parsed.error) {
    const summary = parsed.error.summary || parsed.error.detail || parsed.error.code || 'npm audit API error';
    return { ok: false, error: String(summary), items: [] };
  }
  const vulns = parsed.vulnerabilities || {};
  const items = [];
  for (const [name, info] of Object.entries(vulns)) {
    const sev = String(info?.severity || '').toLowerCase();
    if (sev === 'high' || sev === 'critical') {
      items.push({
        name,
        severity: sev,
        range: String(info?.range || ''),
        fixAvailable: Boolean(info?.fixAvailable),
      });
    }
  }
  return {
    ok: items.length === 0 && (res.status === 0 || res.status === null),
    items,
    error: items.length === 0 && res.status && res.status !== 0 ? (res.stderr?.trim() || `npm audit exit ${res.status}`) : null,
  };
}

function runCargoAudit() {
  const lockPath = path.join(ROOT, 'src-tauri', 'Cargo.lock');
  if (!fs.existsSync(lockPath)) {
    return { ok: true, items: [], skipped: true, fixed: [] };
  }
  const args = ['audit', '--json', '-f', lockPath];
  const res = spawnSync('cargo', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || '{}');
  } catch {
    return {
      ok: false,
      items: [],
      error: res.stderr?.trim() || 'Failed to parse cargo audit JSON',
      fixed: [],
    };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.vulnerabilities) {
    return {
      ok: false,
      items: [],
      error: res.stderr?.trim() || `cargo audit returned unexpected output (exit ${res.status ?? 'unknown'})`,
      fixed: [],
    };
  }
  const list = parsed?.vulnerabilities?.list || [];
  const items = list.map((entry) => ({
    id: String(entry?.advisory?.id || ''),
    package: String(entry?.package?.name || ''),
    version: String(entry?.package?.version || ''),
    title: String(entry?.advisory?.title || ''),
    patched: Array.isArray(entry?.versions?.patched) ? entry.versions.patched.join(', ') : '',
  }));

  const fixed = [];
  if (FIX_RUST && items.length > 0) {
    const pkgs = [...new Set(items.filter((i) => i.patched).map((i) => i.package))];
    for (const pkg of pkgs) {
      const upd = spawnSync(
        'cargo',
        ['update', '--manifest-path', path.join(ROOT, 'src-tauri', 'Cargo.toml'), '-p', pkg],
        { cwd: ROOT, encoding: 'utf8' },
      );
      if (upd.status === 0) fixed.push(pkg);
    }
  }

  return { ok: items.length === 0, items, fixed, error: null };
}

const npmRes = runNpmAudit();
let cargoRes = runCargoAudit();
let remainingCargo = cargoRes;
if (FIX_RUST && cargoRes.fixed.length > 0) {
  // Re-run audit after compatible cargo updates so report reflects residual advisories.
  const recheck = runCargoAudit();
  remainingCargo = { ...recheck, fixed: cargoRes.fixed };
}

const lines = [
  '# Weekly Dependency Advisories Report',
  '',
  `- Generated: ${new Date().toISOString()}`,
  `- Mode: \`${FIX_RUST ? '--fix-rust' : 'report-only'}\``,
  '',
  '## npm (`--omit=dev --audit-level=high`)',
  '',
];
if (npmRes.error) {
  lines.push(`- **Error**: ${npmRes.error}`);
} else if (npmRes.items.length === 0) {
  lines.push('- No high/critical production advisories.');
} else {
  lines.push('| Package | Severity | Range | Fix Available |', '| :--- | :--- | :--- | :--- |');
  for (const item of npmRes.items) {
    lines.push(`| \`${item.name}\` | ${item.severity} | \`${item.range}\` | ${item.fixAvailable ? 'yes' : 'no'} |`);
  }
}

lines.push('', '## Rust (`src-tauri/Cargo.lock`)', '');
if (remainingCargo.error) {
  lines.push(`- **Error**: ${remainingCargo.error}`);
} else if (remainingCargo.items.length === 0) {
  lines.push('- No known RustSec advisories.');
} else {
  lines.push('| ID | Crate | Version | Patched | Title |', '| :--- | :--- | :--- | :--- | :--- |');
  for (const item of remainingCargo.items) {
    lines.push(`| \`${item.id}\` | \`${item.package}\` | \`${item.version}\` | \`${item.patched || '-'}\` | ${item.title} |`);
  }
}
if (remainingCargo.fixed?.length) {
  lines.push('', `Auto-updated compatible crates: ${remainingCargo.fixed.map((p) => `\`${p}\``).join(', ')}`);
}
lines.push('');

const reportText = lines.join('\n');
if (REPORT_PATH) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, reportText, 'utf8');
}
console.log(reportText);

const hasFindings =
  Boolean(npmRes.error) ||
  npmRes.items.length > 0 ||
  Boolean(remainingCargo.error) ||
  remainingCargo.items.length > 0;
process.exit(hasFindings ? 1 : 0);
