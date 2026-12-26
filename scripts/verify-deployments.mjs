#!/usr/bin/env node
/**
 * Cross-platform PureLuker deployed-frontend health monitor.
 * Works on Linux, macOS, and Windows (zero external dependencies, Node >= 20).
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_TARGETS = [
  { name: 'GitHub Pages', url: 'https://jiozhaoyue.github.io/PureLuker/', required: true },
  { name: 'Vercel', url: 'https://pureluker.vercel.app/', required: true },
  { name: 'Cloudflare Pages', url: 'https://pureluker.pages.dev/', required: true },
  { name: 'Netlify', url: 'https://pureluker-mirror.netlify.app/', required: false },
];

function getArgValue(name) {
  const eq = process.argv.find((a) => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1).trim();
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return String(process.argv[idx + 1]).trim();
  }
  return '';
}

function normalizeBaseUrl(raw) {
  const trimmed = String(raw || '').trim();
  return trimmed.endsWith('/') ? trimmed : trimmed + '/';
}

const TIMEOUT_MS = Number(getArgValue('--timeout-ms') || process.env.DEPLOY_CHECK_TIMEOUT_MS || 12000);
const JSON_OUT = getArgValue('--json-out');
const ALLOW_OPTIONAL_404 = process.argv.includes('--allow-optional-404');
const customUrlsRaw = getArgValue('--urls') || process.env.PURELUKER_DEPLOY_URLS || '';

const targets = customUrlsRaw
  ? customUrlsRaw.split(',').map((u) => u.trim()).filter(Boolean).map((url, idx) => ({
      name: 'Custom-' + (idx + 1),
      url: normalizeBaseUrl(url),
      required: true,
    }))
  : DEFAULT_TARGETS.map((t) => ({ ...t, url: normalizeBaseUrl(t.url) }));

function fmtErr(err) {
  if (err && err.name === 'AbortError') return 'timeout(' + TIMEOUT_MS + 'ms)';
  return String((err && err.message) || err);
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'PureLuker-DeployMonitor/1.0',
        'Cache-Control': 'no-cache',
      },
      ...opts,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function checkAsset(baseUrl, relPath, method = 'HEAD') {
  const targetUrl = new URL(relPath, baseUrl).toString();
  const started = Date.now();
  try {
    let res = await fetchWithTimeout(targetUrl, { method });
    if (method === 'HEAD' && (res.status === 405 || res.status === 403)) {
      res = await fetchWithTimeout(targetUrl, { method: 'GET' });
    }
    return {
      path: relPath,
      url: targetUrl,
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      ms: Date.now() - started,
      error: null,
    };
  } catch (err) {
    return {
      path: relPath,
      url: targetUrl,
      ok: false,
      status: 0,
      contentType: '',
      ms: Date.now() - started,
      error: fmtErr(err),
    };
  }
}

async function checkDeployment(target) {
  const issues = [];
  const started = Date.now();

  let htmlStatus = 0;
  let htmlOk = false;
  try {
    const res = await fetchWithTimeout(target.url, { method: 'GET' });
    htmlStatus = res.status;
    htmlOk = res.ok;
    if (res.ok) {
      const html = await res.text();
      const hasMarker = html.includes('PureLuker') || html.includes('SillyTavern') || html.includes('pureluker-shim.js') || html.includes('pure-shim.js');
      if (!hasMarker) issues.push('root HTML missing PureLuker/shim marker');
    } else {
      issues.push('root HTML returned HTTP ' + res.status);
    }
  } catch (err) {
    issues.push('root HTML unreachable: ' + fmtErr(err));
  }

  let swCheck = { ok: false, status: 0, hasVfsHook: false, hasDbOpen: false };
  try {
    const res = await fetchWithTimeout(new URL('sw.js', target.url).toString(), { method: 'GET' });
    swCheck.status = res.status;
    if (res.ok) {
      const code = await res.text();
      swCheck.hasVfsHook = code.includes('resolveVfsExtensionFile') && code.includes('/scripts/extensions/third-party/');
      swCheck.hasDbOpen = code.includes("indexedDB.open('pureluker')") || code.includes('indexedDB.open("pureluker")');
      swCheck.ok = swCheck.hasVfsHook && swCheck.hasDbOpen;
      if (!swCheck.hasVfsHook) issues.push('sw.js missing third-party VFS extension hook');
      if (!swCheck.hasDbOpen) issues.push('sw.js missing IndexedDB pureluker open()');
    } else {
      issues.push('sw.js returned HTTP ' + res.status);
    }
  } catch (err) {
    issues.push('sw.js unreachable: ' + fmtErr(err));
  }

  let buildMeta = null;
  try {
    const res = await fetchWithTimeout(new URL('build-meta.json', target.url).toString(), { method: 'GET' });
    if (res.ok) {
      buildMeta = await res.json();
    } else {
      issues.push('build-meta.json returned HTTP ' + res.status);
    }
  } catch (err) {
    issues.push('build-meta.json error: ' + fmtErr(err));
  }

  const assets = await Promise.all([
    checkAsset(target.url, 'pureluker-shim.js', 'HEAD'),
    checkAsset(target.url, 'pureluker-backend.js', 'HEAD'),
    checkAsset(target.url, 'pureluker-overlay.json', 'HEAD'),
  ]);
  for (const a of assets) {
    if (!a.ok) issues.push(a.path + ' returned ' + (a.status ? 'HTTP ' + a.status : a.error));
  }

  const healthy = issues.length === 0 && htmlOk && swCheck.ok;
  return {
    name: target.name,
    url: target.url,
    required: target.required,
    healthy,
    status: htmlStatus,
    latencyMs: Date.now() - started,
    commit: (buildMeta && buildMeta.commit) || null,
    version: (buildMeta && buildMeta.version) || null,
    builtAt: (buildMeta && buildMeta.builtAt) || null,
    sw: swCheck,
    assets,
    issues,
  };
}

async function main() {
  const results = await Promise.all(targets.map(checkDeployment));
  const commits = new Set(results.filter((r) => r.commit).map((r) => r.commit));
  const hasCommitDrift = commits.size > 1;
  const requiredFailures = results.filter((r) => r.required && !r.healthy);
  const optionalFailures = results.filter((r) => !r.required && !r.healthy);

  console.log('=== PureLuker Deployed Frontend Health Report ===');
  for (const r of results) {
    const badge = r.healthy ? 'OK' : (r.required ? 'FAIL' : 'WARN');
    const shortSha = r.commit ? r.commit.slice(0, 7) : 'unknown';
    console.log('[' + badge + '] ' + r.name + ' (' + r.url + ') | HTTP ' + (r.status || 'ERR') + ' | ' + r.latencyMs + 'ms | sha=' + shortSha + ' | ver=' + (r.version || '?'));
    for (const issue of r.issues) console.log('       - ' + issue);
  }
  if (hasCommitDrift) {
    console.log('[WARN] Commit drift detected across deployments: ' + Array.from(commits).map((c) => c.slice(0, 7)).join(', '));
  }

  const report = {
    checkedAt: new Date().toISOString(),
    platform: process.platform + '-' + process.arch,
    node: process.version,
    healthy: requiredFailures.length === 0 && (ALLOW_OPTIONAL_404 || optionalFailures.length === 0),
    hasCommitDrift,
    results,
  };

  if (JSON_OUT) {
    fs.mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
    fs.writeFileSync(JSON_OUT, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (requiredFailures.length > 0) process.exit(1);
  if (!ALLOW_OPTIONAL_404 && optionalFailures.length > 0) process.exit(2);
}

main().catch((err) => {
  console.error('[verify-deployments] fatal:', err);
  process.exit(1);
});
