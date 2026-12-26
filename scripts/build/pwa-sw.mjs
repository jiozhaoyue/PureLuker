import fs from 'node:fs';
import path from 'node:path';
import { generateDocsSite } from '../generate-docs.mjs';

export function buildServiceWorkerSource({ targetId, dbName, shimFilename, corePrecache }) {
  const swVersion = `${targetId}-${Date.now().toString(36)}`;
  return {
    swVersion,
    content: `/* Auto-generated PureLuker Offline Service Worker (${swVersion}) */
const CACHE_NAME = 'pureluker-shell-${swVersion}';
const CORE_PRECACHE = ${JSON.stringify(Array.from(new Set(corePrecache)))};
const CRITICAL_PRECACHE = new Set(['./', './index.html', './${shimFilename}', './pureluker-backend.js']);
const RETRY_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [150, 400, 900];
const FETCH_TIMEOUT_MS = 8000;
let dbPromise = null;

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildTimedInit(req, attempt) {
  const init = {};
  if (attempt > 0) init.cache = 'no-store';
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeoutSig = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    init.signal = req.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([req.signal, timeoutSig])
      : (req.signal || timeoutSig);
  }
  return init;
}

async function fetchWithRetry(req) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const init = buildTimedInit(req, attempt);
      const nextReq = attempt === 0 && Object.keys(init).length === 0 ? req : new Request(req, init);
      const res = await fetch(nextReq);
      if (!RETRY_STATUSES.has(res.status) || attempt === RETRY_DELAYS_MS.length) {
        return res;
      }
    } catch (err) {
      if (req.signal && req.signal.aborted) throw err;
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length) {
        throw err;
      }
    }
    await waitMs(RETRY_DELAYS_MS[attempt]);
  }
  throw lastError || new Error('Fetch failed');
}

function openVfsDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const reqOpen = indexedDB.open('${dbName}');
    reqOpen.onerror = () => { dbPromise = null; reject(reqOpen.error || new Error('IDB open error')); };
    reqOpen.onblocked = () => { dbPromise = null; reject(new Error('IDB blocked')); };
    reqOpen.onsuccess = () => {
      const db = reqOpen.result;
      db.onversionchange = () => { try { db.close(); } catch {} dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
  });
  return dbPromise;
}

async function readVfsExtensionFile(vfsKey) {
  const db = await openVfsDb();
  if (!db.objectStoreNames.contains('vfs')) return null;
  return await new Promise((resolve) => {
    try {
      const tx = db.transaction('vfs', 'readonly');
      const getReq = tx.objectStore('vfs').get(vfsKey);
      getReq.onerror = () => resolve(null);
      getReq.onsuccess = () => resolve(getReq.result || null);
    } catch {
      resolve(null);
    }
  });
}

async function resolveVfsExtensionFile(relExt) {
  let normalized = String(relExt || ''); while (normalized.startsWith('/')) normalized = normalized.slice(1);
  if (!normalized || normalized.includes('..')) return null;
  const directCandidates = [
    '/app/data/default-user/extensions/' + normalized,
    '/app/public/scripts/extensions/third-party/' + normalized,
  ];
  for (const key of directCandidates) {
    const hit = await readVfsExtensionFile(key);
    if (hit && hit.kind === 'file' && hit.bytes) return hit;
  }
  const db = await openVfsDb();
  if (!db.objectStoreNames.contains('vfs')) return null;
  const suffix = '/extensions/' + normalized;
  return await new Promise((resolve) => {
    try {
      const tx = db.transaction('vfs', 'readonly');
      const store = tx.objectStore('vfs');
      const keysReq = store.getAllKeys();
      keysReq.onerror = () => resolve(null);
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
        const matchKey = keys.find(
          (k) => typeof k === 'string' && k.startsWith('/app/data/') && k.endsWith(suffix),
        );
        if (!matchKey) return resolve(null);
        const getReq = store.get(matchKey);
        getReq.onerror = () => resolve(null);
        getReq.onsuccess = () => resolve(getReq.result || null);
      };
    } catch {
      resolve(null);
    }
  });
}

function trackBackgroundWrite(event, promise) {
  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(promise);
  }
  return promise;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        CORE_PRECACHE.map(async (assetUrl) => {
          const res = await fetchWithRetry(new Request(assetUrl, { cache: 'reload' }));
          if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + assetUrl);
          await cache.put(assetUrl, res);
        }),
      );
      const criticalFailure = results.find(
        (r, idx) => r.status === 'rejected' && CRITICAL_PRECACHE.has(CORE_PRECACHE[idx]),
      );
      if (criticalFailure && criticalFailure.status === 'rejected') {
        throw criticalFailure.reason;
      }
    }).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('pureluker-shell-') && k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Serve installed third-party frontend extensions straight from singleton IndexedDB VFS handle
  if (url.pathname.includes('/scripts/extensions/third-party/')) {
    const marker = '/scripts/extensions/third-party/';
    const relExt = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(marker) + marker.length));
    const extMime = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.cjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.woff2': 'font/woff2',
      '.wasm': 'application/wasm',
      '.txt': 'text/plain; charset=utf-8',
    };
    const dotIdx = relExt.lastIndexOf('.');
    const ctGuess = (dotIdx >= 0 && extMime[relExt.slice(dotIdx).toLowerCase()]) || 'application/octet-stream';
    event.respondWith(
      resolveVfsExtensionFile(relExt)
        .then((rec) => {
          if (!rec || rec.kind !== 'file' || !rec.bytes) {
            return fetchWithRetry(req);
          }
          const body = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
          return new Response(body, { status: 200, headers: { 'Content-Type': ctGuess } });
        })
        .catch(() => fetchWithRetry(req)),
    );
    return;
  }

  const isHtmlOrShim =
    req.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('pureluker-shim.js') ||
    url.pathname.endsWith('pure-shim.js') ||
    url.pathname.endsWith('pureluker-backend.js') ||
    url.pathname.endsWith('pureluker-overlay.json');

  if (isHtmlOrShim) {
    event.respondWith(
      fetchWithRetry(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            trackBackgroundWrite(event, caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {}));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html'))),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetchWithRetry(req).then((res) => {
        if (res.ok && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          trackBackgroundWrite(event, caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {}));
        }
        return res;
      });
    }),
  );
});
`,
  };
}

/**
 * Applies HTML/PWA manifest branding, emits hardened offline Service Worker (`sw.js`),
 * copies brand silhouette icons, builds docs site, and ensures static placeholders.
 */
export async function emitPwaAndShellAssets({
  rootDir,
  target,
  distWeb,
  frontendManifest,
  iconsDir,
  docsSiteDir,
  brandName,
  dbName,
  shimFilename,
}) {
  const brandDesc = `${brandName} — Pure frontend Web/PWA shell (${target.repository}) with direct CORS APIs, PT/PL v1 remote proxy, native ST/Luker backend mode, and parasitic host toggle.`;

  function applyHtmlBranding(rawHtml, injectShim = false) {
    let out = rawHtml;
    out = out.replace(/<title>[^<]*<\/title>/i, `<title>${brandName}</title>`);
    out = out.replace(/<base\s+href="\/"\s*>/i, '<base href="./">');
    out = out.replace(
      /(<meta\s+name=["'](?:description|application-name|apple-mobile-web-app-title)["']\s+content=["'])[^"']*(['"])/gi,
      (_m, pre, post) => `${pre}${/description/i.test(pre) ? brandDesc : brandName}${post}`,
    );
    out = out.replace(/(<meta\s+property=["']og:title["']\s+content=["'])[^"']*(['"])/gi, `$1${brandName}$2`);
    out = out.replace(/(<meta\s+property=["']og:description["']\s+content=["'])[^"']*(['"])/gi, `$1${brandDesc}$2`);

    if (!/name=["']description["']/i.test(out)) {
      out = out.replace(/<head>/i, `<head>\n    <meta name="description" content="${brandDesc}">`);
    }
    if (!/name=["']apple-mobile-web-app-title["']/i.test(out)) {
      out = out.replace(/<head>/i, `<head>\n    <meta name="apple-mobile-web-app-title" content="${brandName}">`);
    }
    if (!/name=["']application-name["']/i.test(out)) {
      out = out.replace(/<head>/i, `<head>\n    <meta name="application-name" content="${brandName}">`);
    }
    if (injectShim && !out.includes(shimFilename)) {
      out = out.replace(/<head>/i, `<head>\n    <script src="./${shimFilename}"></script>`);
    }
    if (target.includeIcons !== false && !out.includes('favicon.svg')) {
      out = out.replace(
        /<link\s+rel=["'](?:shortcut\s+)?icon["'][^>]*favicon\.ico["'][^>]*>/i,
        `<link rel="mask-icon" href="favicon.svg" color="#000000">\n    <link rel="alternate icon" type="image/png" href="favicon.png">\n    <link rel="icon" type="image/svg+xml" href="favicon.svg">`,
      );
    }
    return out;
  }

  const indexPath = path.join(distWeb, 'index.html');
  fs.writeFileSync(indexPath, applyHtmlBranding(fs.readFileSync(indexPath, 'utf8'), true), 'utf8');

  const loginPath = path.join(distWeb, 'login.html');
  try {
    const loginHtml = fs.readFileSync(loginPath, 'utf8');
    fs.writeFileSync(loginPath, applyHtmlBranding(loginHtml, false), 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  const webManifestPath = path.join(distWeb, 'manifest.json');
  let webManifestRaw = null;
  try {
    webManifestRaw = fs.readFileSync(webManifestPath, 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  if (webManifestRaw !== null) {
    const manifest = JSON.parse(webManifestRaw);
    manifest.name = brandName;
    manifest.short_name = brandName;
    manifest.description = brandDesc;
    manifest.start_url = './';
    manifest.scope = './';
    manifest.background_color = '#1A1A1E';
    manifest.theme_color = '#1A1A1E';
    manifest.display = 'standalone';
    manifest.file_handlers = [
      {
        action: './',
        accept: {
          'application/zip': ['.zip'],
          'image/png': ['.png'],
          'application/json': ['.json'],
        },
      },
    ];
    manifest.share_target = {
      action: './',
      method: 'GET',
      enctype: 'application/x-www-form-urlencoded',
      params: { title: 'title', text: 'text', url: 'url' },
    };
    if (target.includeIcons !== false && Array.isArray(manifest.icons)) {
      manifest.icons = manifest.icons.map((ic) => ({ ...ic, purpose: 'any' }));
      manifest.icons.push(
        { src: 'img/maskable-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: 'img/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      );
    }
    fs.writeFileSync(webManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }

  const corePrecache = ['./', './index.html', './manifest.json', `./${shimFilename}`, './pureluker-backend.js', './pureluker-overlay.json'];
  if (frontendManifest?.bundles) {
    const addBundle = (u) => {
      if (typeof u === 'string' && u.startsWith('/_assets/')) {
        corePrecache.push(`.${u}`);
      }
    };
    addBundle(frontendManifest.bundles.appInit);
    addBundle(frontendManifest.bundles.appCore);
    addBundle(frontendManifest.bundles.libCore);
    addBundle(frontendManifest.bundles.faviconTheme);
    for (const extUrl of Object.values(frontendManifest.bundles.extensions || {})) {
      addBundle(extUrl);
    }
  }

  const sw = buildServiceWorkerSource({ targetId: target.id, dbName, shimFilename, corePrecache });
  fs.writeFileSync(path.join(distWeb, 'sw.js'), sw.content, 'utf8');
  console.log(`[build:${target.id}] Emitted offline Service Worker: sw.js (${sw.swVersion}, precache=${corePrecache.length})`);

  if (target.includeIcons !== false) {
    const iconCopies = [
      ['favicon.ico', 'favicon.ico'],
      ['favicon.png', 'favicon.png'],
      ['favicon-dark.png', 'favicon-dark.png'],
      ['favicon.svg', 'favicon.svg'],
      ['favicon-dark.svg', 'favicon-dark.svg'],
      ['logo.png', 'img/logo.png'],
      ['logo-dark.png', 'img/logo-dark.png'],
      ['logo-light.png', 'img/logo-light.png'],
      ['logo.svg', 'img/logo.svg'],
      ['apple-icon-57x57.png', 'img/apple-icon-57x57.png'],
      ['apple-icon-72x72.png', 'img/apple-icon-72x72.png'],
      ['apple-icon-114x114.png', 'img/apple-icon-114x114.png'],
      ['apple-icon-144x144.png', 'img/apple-icon-144x144.png'],
      ['apple-icon-192x192.png', 'img/apple-icon-192x192.png'],
      ['apple-icon-512x512.png', 'img/apple-icon-512x512.png'],
      ['maskable-192x192.png', 'img/maskable-192x192.png'],
      ['maskable-512x512.png', 'img/maskable-512x512.png'],
    ];
    for (const [src, dst] of iconCopies) {
      const srcFile = path.join(iconsDir, src);
      const dstFile = path.join(distWeb, dst);
      if (fs.existsSync(srcFile)) {
        fs.mkdirSync(path.dirname(dstFile), { recursive: true });
        fs.copyFileSync(srcFile, dstFile);
      }
    }
  }

  if (target.includeDocs !== false) {
    await generateDocsSite();
    if (fs.existsSync(docsSiteDir)) {
      fs.cpSync(docsSiteDir, path.join(distWeb, 'docs'), { recursive: true });
      console.log(`[build:${target.id}] Copied generated Luker-style docs site to ${path.relative(rootDir, distWeb)}/docs/`);
    }
  }

  const bgDir = path.join(distWeb, 'backgrounds');
  fs.mkdirSync(bgDir, { recursive: true });
  fs.writeFileSync(
    path.join(bgDir, '__transparent.png'),
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=', 'base64'),
  );
  fs.writeFileSync(path.join(distWeb, '.nojekyll'), '', 'utf8');
  const altstoreSrc = path.join(rootDir, 'packaging', 'altstore', 'altstore-source.json');
  if (fs.existsSync(altstoreSrc)) {
    fs.copyFileSync(altstoreSrc, path.join(distWeb, 'altstore-source.json'));
  }

  const actPillPath = path.join(distWeb, 'scripts', 'activity-pill.js');
  try {
    const txt = fs.readFileSync(actPillPath, 'utf8').replace(/['"]\.\.\/css\/activity-pill\.css['"]|['"]\/css\/activity-pill\.css['"]/g, "'css/activity-pill.css'");
    fs.writeFileSync(actPillPath, txt, 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  // Always bundle full unmodified AGPL-3.0 license text + dynamic source offer (AGPL-3.0 §§4, 5, 6, 13)
  const rootLicense = path.join(rootDir, 'LICENSE');
  if (!fs.existsSync(rootLicense) || fs.statSync(rootLicense).size < 30000) {
    throw new Error('Root LICENSE missing or truncated; full unmodified GNU AGPLv3 text is required.');
  }
  fs.copyFileSync(rootLicense, path.join(distWeb, 'LICENSE'));

  const baseNoticePath = path.join(rootDir, 'THIRD_PARTY_NOTICES.txt');
  const baseNotice = fs.existsSync(baseNoticePath) ? fs.readFileSync(baseNoticePath, 'utf8').trimEnd() : '';
  const lockFileAbs = path.join(rootDir, target.lockFile || 'upstream.lock.json');
  let lockMeta = { repository: target.repository, tag: '', commit: '' };
  if (fs.existsSync(lockFileAbs)) {
    try {
      lockMeta = { ...lockMeta, ...JSON.parse(fs.readFileSync(lockFileAbs, 'utf8')) };
    } catch {}
  }
  const pkgVer = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version || '';
    } catch {
      return '';
    }
  })();
  const buildOffer = [
    '',
    'Build-Specific Source Lock',
    '--------------------------',
    `- Product:            ${brandName} ${pkgVer}`,
    `- Target ID:          ${target.id}`,
    `- Upstream repo:      https://github.com/${lockMeta.repository || target.repository}`,
    `- Upstream tag:       ${lockMeta.tag || '(branch tip)'}`,
    `- Upstream commit:    ${lockMeta.commit || '(unknown)'}`,
    '- PureLuker source:   https://github.com/jiozhaoyue/PureLuker',
    '- License text file:  ./LICENSE (GNU Affero General Public License v3.0 only)',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(distWeb, 'THIRD_PARTY_NOTICES.txt'), `${baseNotice}\n${buildOffer}`, 'utf8');
}
