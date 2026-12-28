#!/usr/bin/env node
/**
 * PureLuker Unified Dual-Engine Builder (dist/unified/)
 * Deduplicates shared assets between Luker (dist/web) and SillyTavern (dist/sillytavern)
 * into common/, emits exact O(1) engines/{luker,sillytavern}/manifest.json route maps,
 * and generates the overlay-routing Service Worker (sw.js).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './targets.mjs';

const LUKER_DIR = path.join(ROOT, 'dist', 'web');
const ST_DIR = path.join(ROOT, 'dist', 'sillytavern');
const OUT_DIR = path.join(ROOT, 'dist', 'unified');

const ROOT_SHARED_FILES = new Set([
  'pureluker-shim.js',
  'pure-shim.js',
  'pureluker-settings.html',
  'pureluker-settings.js',
  'manifest.json',
  'altstore-source.json',
  'build-meta.json',
]);

const SKIP_FILES = new Set(['sw.js']);

function ensureEngineBuilt(dir, targetId) {
  if (!fs.existsSync(path.join(dir, 'index.html')) || process.argv.includes('--rebuild')) {
    console.log(`[build:unified] Building target=${targetId} ...`);
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs'), '--target', targetId], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  }
}

function walkFiles(baseDir) {
  const map = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        const rel = path.relative(baseDir, abs).split(path.sep).join('/');
        if (SKIP_FILES.has(rel)) continue;
        const buf = fs.readFileSync(abs);
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        map.set(rel, { abs, size: buf.length, hash });
      }
    }
  }
  walk(baseDir);
  return map;
}

function copyFileEnsured(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function buildUnifiedSw(version) {
  return `/* Auto-generated PureLuker Unified Dual-Engine Service Worker (${version}) */
const CACHE_NAME = 'pureluker-unified-${version}';
const STATE_DB = 'pureluker_sw_state';
const STATE_STORE = 'kv';
const VALID_ENGINES = new Set(['luker', 'sillytavern']);
let activeEngine = 'luker';
const manifests = Object.create(null);

function openStateDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(STATE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STATE_STORE)) {
        req.result.createObjectStore(STATE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readStoredEngine() {
  try {
    const db = await openStateDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const req = tx.objectStore(STATE_STORE).get('activeEngine');
      req.onsuccess = () => resolve(VALID_ENGINES.has(req.result) ? req.result : 'luker');
      req.onerror = () => resolve('luker');
    });
  } catch {
    return 'luker';
  }
}

async function writeStoredEngine(engine) {
  try {
    const db = await openStateDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STATE_STORE, 'readwrite');
      tx.objectStore(STATE_STORE).put(engine, 'activeEngine');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

async function loadManifest(engine) {
  if (manifests[engine]) return manifests[engine];
  const url = new URL('./engines/' + engine + '/manifest.json', self.registration.scope).href;
  const cache = await caches.open(CACHE_NAME);
  let res = await cache.match(url);
  if (!res) {
    res = await fetch(url);
    if (res.ok) await cache.put(url, res.clone());
  }
  if (!res || !res.ok) return null;
  const parsed = await res.json();
  manifests[engine] = parsed && parsed.files ? parsed.files : {};
  return manifests[engine];
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    activeEngine = await readStoredEngine();
    await loadManifest(activeEngine);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    activeEngine = await readStoredEngine();
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('pureluker-') && k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SWITCH_ENGINE' && VALID_ENGINES.has(data.engine)) {
    const next = data.engine;
    event.waitUntil((async () => {
      activeEngine = next;
      await writeStoredEngine(next);
      await loadManifest(next);
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage({ ok: true, engine: next });
      }
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  let rel = url.pathname.slice(scopePath.length).replace(/^\/+/, '');
  if (!rel || rel === '/') rel = 'index.html';
  if (rel.startsWith('api/') || rel.startsWith('__pureluker_') || rel.startsWith('engines/') || rel.startsWith('common/')) {
    return;
  }

  event.respondWith((async () => {
    const map = await loadManifest(activeEngine);
    const mapped = map && map[rel];
    const targetUrl = mapped ? new URL('./' + mapped, self.registration.scope).href : req.url;
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(targetUrl);
    if (cached) return cached;
    const fetched = await fetch(targetUrl);
    if (fetched && fetched.ok && mapped) {
      await cache.put(targetUrl, fetched.clone());
    }
    return fetched;
  })());
});
`;
}

ensureEngineBuilt(LUKER_DIR, 'luker');
ensureEngineBuilt(ST_DIR, 'sillytavern');

const lukerFiles = walkFiles(LUKER_DIR);
const stFiles = walkFiles(ST_DIR);

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const lukerManifest = {};
const stManifest = {};
let commonCount = 0;
let commonBytes = 0;
let lukerDeltaBytes = 0;
let stDeltaBytes = 0;
let rawLukerBytes = 0;
let rawStBytes = 0;

for (const [rel, info] of lukerFiles.entries()) {
  rawLukerBytes += info.size;
  if (ROOT_SHARED_FILES.has(rel)) {
    copyFileEnsured(info.abs, path.join(OUT_DIR, rel));
    lukerManifest[rel] = rel;
    continue;
  }
  const stInfo = stFiles.get(rel);
  if (stInfo && stInfo.hash === info.hash) {
    const destRel = `common/${rel}`;
    copyFileEnsured(info.abs, path.join(OUT_DIR, destRel));
    lukerManifest[rel] = destRel;
    stManifest[rel] = destRel;
    commonCount++;
    commonBytes += info.size;
  } else {
    const destRel = rel === 'pureluker-backend.js'
      ? 'engines/luker/backend.js'
      : rel === 'pureluker-overlay.json'
        ? 'engines/luker/overlay.json'
        : `engines/luker/files/${rel}`;
    copyFileEnsured(info.abs, path.join(OUT_DIR, destRel));
    lukerManifest[rel] = destRel;
    lukerDeltaBytes += info.size;
  }
}

for (const [rel, info] of stFiles.entries()) {
  rawStBytes += info.size;
  if (ROOT_SHARED_FILES.has(rel)) {
    stManifest[rel] = rel;
    continue;
  }
  if (stManifest[rel]) continue; // already deduplicated into common/
  const destRel = rel === 'pureluker-backend.js'
    ? 'engines/sillytavern/backend.js'
    : rel === 'pureluker-overlay.json'
      ? 'engines/sillytavern/overlay.json'
      : `engines/sillytavern/files/${rel}`;
  copyFileEnsured(info.abs, path.join(OUT_DIR, destRel));
  stManifest[rel] = destRel;
  stDeltaBytes += info.size;
}

// Root fallback entrypoints (default engine = luker) for initial zero-SW boot
for (const bootFile of ['index.html', 'login.html']) {
  if (lukerFiles.has(bootFile)) {
    copyFileEnsured(lukerFiles.get(bootFile).abs, path.join(OUT_DIR, bootFile));
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const builtAt = new Date().toISOString();

fs.writeFileSync(
  path.join(OUT_DIR, 'engines', 'luker', 'manifest.json'),
  JSON.stringify({ engine: 'luker', version: pkg.version, builtAt, files: lukerManifest }, null, 2) + '\n',
);
fs.writeFileSync(
  path.join(OUT_DIR, 'engines', 'sillytavern', 'manifest.json'),
  JSON.stringify({ engine: 'sillytavern', version: pkg.version, builtAt, files: stManifest }, null, 2) + '\n',
);
fs.writeFileSync(
  path.join(OUT_DIR, 'sw.js'),
  buildUnifiedSw(`${pkg.version}-${Date.now().toString(36)}`),
  'utf8',
);

const unifiedTotal = commonBytes + lukerDeltaBytes + stDeltaBytes;
const parallelTotal = rawLukerBytes + rawStBytes;
console.log(
  `[build:unified] DONE -> ${OUT_DIR}\n` +
  `  common/: ${commonCount} files (${(commonBytes / 1024 / 1024).toFixed(2)} MB)\n` +
  `  engines/luker delta: ${(lukerDeltaBytes / 1024 / 1024).toFixed(2)} MB\n` +
  `  engines/sillytavern delta: ${(stDeltaBytes / 1024 / 1024).toFixed(2)} MB\n` +
  `  parallel total: ${(parallelTotal / 1024 / 1024).toFixed(2)} MB -> unified total: ${(unifiedTotal / 1024 / 1024).toFixed(2)} MB (saved ${((parallelTotal - unifiedTotal) / 1024 / 1024).toFixed(2)} MB)`,
);
