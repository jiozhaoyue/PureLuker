import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { generateDocsSite } from './generate-docs.mjs';
import { loadTarget, ROOT } from './targets.mjs';
import { createRuntimeEsbuildPlugin } from './runtime-esbuild-plugin.mjs';
import { buildUpstreamOverlay } from './pack-overlay.mjs';

const target = loadTarget();
const upstreamDir = target.upstreamDirAbs;
const upstreamPublic = path.join(upstreamDir, 'public');
const upstreamNodeModules = path.join(upstreamDir, 'node_modules');
const distDir = path.join(ROOT, 'dist');
const distWeb = target.outDirAbs;
const iconsDir = path.join(ROOT, 'assets', 'icons');
const docsSiteDir = path.join(ROOT, 'docs-site');
const BRAND_NAME = target.brandName || 'PureLuker';
const UPSTREAM_BRAND = target.upstreamBrand || 'Luker';
const DB_NAME = target.dbName || 'pureluker';
const SHIM_FILENAME = target.shimFilename || 'pureluker-shim.js';

if (!fs.existsSync(path.join(upstreamPublic, 'index.html'))) {
  throw new Error(`Upstream public/ not found at ${upstreamPublic}. Run npm run fetch-upstream -- --target=${target.id} first.`);
}

// 0. Ensure upstream JS dependencies are installed (no native compilation needed)
if (fs.existsSync(path.join(upstreamDir, 'package-lock.json')) && !fs.existsSync(path.join(upstreamNodeModules, 'lodash'))) {
  console.log(`[build:${target.id}] Installing upstream JS dependencies (--omit=dev --ignore-scripts)...`);
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: upstreamDir,
    stdio: 'inherit',
  });
}

fs.rmSync(distWeb, { recursive: true, force: true });
fs.mkdirSync(distWeb, { recursive: true });

// 1. Copy upstream Luker public/ intact into dist/web/
fs.cpSync(upstreamPublic, distWeb, { recursive: true });

// Ensure dynamic user.css exists so index.html never 404s on static hosts
const userCssPath = path.join(distWeb, 'css', 'user.css');
if (!fs.existsSync(userCssPath)) {
  fs.mkdirSync(path.dirname(userCssPath), { recursive: true });
  fs.writeFileSync(userCssPath, '/* PureLuker user stylesheet */\n', 'utf8');
}

// 2. Bundle upstream Luker vendor libraries (lib.core, lib.optional, codemirror) via esbuild
const vendorEntries = [
  ['lib-bundle-core.js', 'lib.core.bundle.js'],
  ['lib-bundle-optional.js', 'lib.optional.bundle.js'],
  ['lib-bundle-codemirror.js', 'codemirror.bundle.js'],
];

const vendorBuildResults = await Promise.all(
  vendorEntries.map(async ([srcName, outName]) => {
    const entryPath = path.join(upstreamPublic, srcName);
    if (!fs.existsSync(entryPath)) return null;
    await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      nodePaths: [upstreamNodeModules],
      define: {
        'process.env.NODE_ENV': '"production"',
        global: 'globalThis',
      },
      outfile: path.join(distWeb, outName),
    });
    return outName;
  }),
);

// 2b. Bundle SillyTavern's webpack-style public/lib.js when present (no webpack needed)
const stLibEntry = path.join(upstreamPublic, 'lib.js');
if (vendorBuildResults.every((r) => r === null) && fs.existsSync(stLibEntry)) {
  const stLibSrc = fs.readFileSync(stLibEntry, 'utf8');
  if (/from\s+['"]lodash['"]/.test(stLibSrc)) {
    const patchedStLibSrc = /window\._\s*=|globalThis\._\s*=/.test(stLibSrc)
      ? stLibSrc
      : `${stLibSrc}\nif (typeof window !== 'undefined' && !('_' in window)) { window._ = lodash; }\n`;
    await esbuild.build({
      stdin: {
        contents: patchedStLibSrc,
        resolveDir: upstreamPublic,
        sourcefile: 'lib.js',
        loader: 'js',
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      nodePaths: [upstreamNodeModules],
      define: {
        'process.env.NODE_ENV': '"production"',
        global: 'globalThis',
      },
      outfile: path.join(distWeb, 'lib.js'),
    });
    vendorBuildResults.push('lib.js');
  }
}

// 2c. Expose legacy global window._ (lodash) for community extensions (e.g. JS-Slash-Runner, ST-Prompt-Template)
const outLibJsPath = path.join(distWeb, 'lib.js');
if (vendorBuildResults.includes('lib.core.bundle.js') && fs.existsSync(outLibJsPath)) {
  const lukerLibSrc = fs.readFileSync(outLibJsPath, 'utf8');
  if (!/window\._\s*=|globalThis\._\s*=/.test(lukerLibSrc) && /window\.droll\s*=\s*droll;/.test(lukerLibSrc)) {
    fs.writeFileSync(
      outLibJsPath,
      lukerLibSrc.replace(
        /window\.droll\s*=\s*droll;/,
        "window.droll = droll;\n    if (!('_' in window)) {\n        // @ts-ignore\n        window._ = lodash;\n    }",
      ),
      'utf8',
    );
  }
}
console.log('[build] Bundled upstream vendor modules:', vendorBuildResults.filter(Boolean).join(', '));

// 3. Rewrite root-relative static asset paths in dist/web (.js, .mjs, .css, .html)
const STATIC_PREFIXES =
  '(?:scripts/|lib/|css/|img/|webfonts/|locales/|assets/|data/|default-user/|docs/|lib\\.core\\.bundle\\.js|lib\\.optional\\.bundle\\.js|codemirror\\.bundle\\.js|script\\.js|lib\\.js|init\\.js|style\\.css)';

const SKIP_REWRITE = new Set([
  'pureluker-shim.js',
  'pure-shim.js',
  'pureluker-backend.js',
  'lib.core.bundle.js',
  'lib.optional.bundle.js',
  'codemirror.bundle.js',
  'lib.js',
]);

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

const jsImportRe = new RegExp(`((?:from|import)\\s*\\(?\\s*['"\`])\\/(${STATIC_PREFIXES}[^'"\`]*['"\`])`, 'g');
const jsDynamicPathRe = new RegExp(
  `(['"\`])\\/(${STATIC_PREFIXES}[^'"\`\\n]*\\.(?:js|mjs|css|json|png|jpg|jpeg|webp|svg|woff2?|ttf|wasm|html))(['"\`])`,
  'g',
);
const cssUrlRe = new RegExp(`(url\\(\\s*['"]?|@import\\s+['"])\\/(${STATIC_PREFIXES}[^'")\\s]+)`, 'g');
const htmlAttrRe = new RegExp(`((?:href|src)=["'])\\/(${STATIC_PREFIXES}[^"']+)`, 'g');

let rewrittenCount = 0;
for (const filePath of walkFiles(distWeb)) {
  const relFromWeb = path.relative(distWeb, filePath).split(path.sep).join('/');
  if (SKIP_REWRITE.has(relFromWeb)) continue;

  const ext = path.extname(filePath).toLowerCase();
  if (!['.js', '.mjs', '.css', '.html'].includes(ext)) continue;

  const dirRel = path.dirname(relFromWeb);
  const depth = dirRel === '.' ? 0 : dirRel.split('/').length;
  const relPrefix = depth === 0 ? './' : '../'.repeat(depth);

  const orig = fs.readFileSync(filePath, 'utf8');
  let next = orig;

  if (ext === '.js' || ext === '.mjs') {
    next = next.replace(jsImportRe, `$1${relPrefix}$2`);
    next = next.replace(jsDynamicPathRe, `$1./$2$3`);
    next = next.replace(/`\/scripts\/extensions\/\$/g, "`${globalThis.__PURELUKER_BASE_PATH__||'/'}scripts/extensions/$");
  } else if (ext === '.css') {
    next = next.replace(cssUrlRe, `$1${relPrefix}$2`);
  } else if (ext === '.html') {
    next = next.replace(htmlAttrRe, `$1${relPrefix}$2`);
  }

  if (next !== orig) {
    fs.writeFileSync(filePath, next, 'utf8');
    rewrittenCount++;
  }
}
console.log(`[build] Rewrote root-relative static paths in ${rewrittenCount} files for subpath portability.`);

// 3b. Replace oversized upstream silent-keepalive.m4a (14.5 MB, 10min stereo AAC)
// with upstream's tiny looping silence.mp3 (2.6 KB) — zero new binary assets, zero ffmpeg dep.
const keepAliveJsPath = path.join(distWeb, 'scripts', 'luker-keep-alive.js');
const oversizedAudioPath = path.join(distWeb, 'sounds', 'silent-keepalive.m4a');
const tinySilencePath = path.join(distWeb, 'sounds', 'silence.mp3');
if (fs.existsSync(keepAliveJsPath) && fs.existsSync(oversizedAudioPath) && fs.existsSync(tinySilencePath)) {
  const kaRaw = fs.readFileSync(keepAliveJsPath, 'utf8');
  if (kaRaw.includes('silent-keepalive.m4a')) {
    fs.writeFileSync(keepAliveJsPath, kaRaw.replace(/silent-keepalive\.m4a/g, 'silence.mp3'), 'utf8');
    fs.rmSync(oversizedAudioPath, { force: true });
    console.log('[build] Replaced 14.5 MB silent-keepalive.m4a with upstream 2.6 KB silence.mp3');
  }
}

// 4. Full i18n dynamic branding replacement across ALL upstream locales/*.json
const tmpBranding = path.join(os.tmpdir(), `pureluker-branding-${process.pid}.mjs`);
try {
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'shim', 'branding.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    outfile: tmpBranding,
  });
  const { replaceBrandInLocaleObject } = await import(`${pathToFileURL(tmpBranding).href}?t=${Date.now()}`);
  const localesDir = path.join(distWeb, 'locales');
  if (fs.existsSync(localesDir)) {
    let localeFilesUpdated = 0;
    let totalReplacements = 0;
    for (const file of fs.readdirSync(localesDir)) {
      if (!file.endsWith('.json')) continue;
      const full = path.join(localesDir, file);
      const raw = fs.readFileSync(full, 'utf8');
      if (!raw.includes(UPSTREAM_BRAND)) continue;
      const parsed = JSON.parse(raw);
      const next = replaceBrandInLocaleObject(parsed, UPSTREAM_BRAND, BRAND_NAME);
      const nextRaw = `${JSON.stringify(next, null, 2)}\n`;
      const beforeCount = (raw.match(new RegExp(`\\b${UPSTREAM_BRAND}\\b`, 'g')) || []).length;
      const afterCount = (nextRaw.match(new RegExp(`\\b${UPSTREAM_BRAND}\\b`, 'g')) || []).length;
      if (nextRaw !== raw) {
        fs.writeFileSync(full, nextRaw, 'utf8');
        localeFilesUpdated++;
        totalReplacements += Math.max(0, beforeCount - afterCount);
      }
    }
    console.log(`[build:${target.id}] Rebranded ${localeFilesUpdated} i18n locale files (${totalReplacements} brand tokens replaced, URLs & keys preserved).`);
  }
} finally {
  try {
    fs.rmSync(tmpBranding, { force: true });
  } catch {}
}

// 5. Bundle thin shell shim (pureluker-shim.js) + real upstream Node.js backend (pureluker-backend.js + pureluker-overlay.json)
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const shimOutPath = path.join(distWeb, SHIM_FILENAME);
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'shim', 'entry.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  define: {
    __PURELUKER_TARGET_ID__: JSON.stringify(target.id),
    __PURELUKER_TARGET_BRAND__: JSON.stringify(BRAND_NAME),
    __PURELUKER_UPSTREAM_BRAND__: JSON.stringify(UPSTREAM_BRAND),
    __PURELUKER_TARGET_DB_NAME__: JSON.stringify(DB_NAME),
    __PURELUKER_VERSION__: JSON.stringify(pkg.version),
  },
  outfile: shimOutPath,
});

// 5a. Bundle real upstream Node.js backend with pure browser Node/FS/Express adapter runtime
const backendEntry = path.join(ROOT, 'src', 'runtime', 'targets', `${target.id}.ts`);
if (!fs.existsSync(backendEntry)) {
  throw new Error(`Missing runtime target entry: ${backendEntry}`);
}
const backendOutPath = path.join(distWeb, 'pureluker-backend.js');
await esbuild.build({
  entryPoints: [backendEntry],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  nodePaths: [upstreamNodeModules],
  inject: [path.join(ROOT, 'src', 'runtime', 'shims', 'globals-inject.ts')],
  plugins: [createRuntimeEsbuildPlugin(upstreamDir)],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  outfile: backendOutPath,
  logLevel: 'warning',
});
const backendSizeMb = (fs.statSync(backendOutPath).size / 1024 / 1024).toFixed(2);
console.log(`[build:${target.id}] Bundled real upstream backend: pureluker-backend.js (${backendSizeMb} MB)`);

// 5b-overlay. Pack read-only upstream VFS overlay (browser config.yaml, default/, package.json, extension manifests)
const overlay = buildUpstreamOverlay(upstreamDir, target.id);
const overlayOutPath = path.join(distWeb, 'pureluker-overlay.json');
fs.writeFileSync(overlayOutPath, JSON.stringify(overlay), 'utf8');
const overlaySizeKb = (fs.statSync(overlayOutPath).size / 1024).toFixed(1);
console.log(`[build:${target.id}] Packed upstream VFS overlay: pureluker-overlay.json (${overlaySizeKb} KB, ${Object.keys(overlay.files || overlay).length} files)`);

if (target.emitUniversalShim) {
  fs.copyFileSync(shimOutPath, path.join(distWeb, 'pure-shim.js'));
  console.log('[build] Emitted universal parasitic shim: dist/web/pure-shim.js');
}

// 5c. Bundle js-tiktoken as a lazy-loaded standalone ESM chunk (keeps pureluker-shim.js ultra-light)
await esbuild.build({
  stdin: {
    contents: `export { getEncoding } from "js-tiktoken";`,
    resolveDir: ROOT,
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: path.join(distWeb, 'tiktoken.browser.js'),
});
console.log('[build] Bundled lazy tokenizer chunk: tiktoken.browser.js');

// 5b. Bundle upstream pure-JS virtual Bash engine (just-bash/browser) as a lazy-loaded standalone chunk
const justBashEntry = path.join(upstreamNodeModules, 'just-bash', 'dist', 'bundle', 'browser.js');
if (fs.existsSync(justBashEntry)) {
  await esbuild.build({
    stdin: {
      contents: `export { Bash, InMemoryFs } from "just-bash/browser";`,
      resolveDir: upstreamDir,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    nodePaths: [upstreamNodeModules],
    plugins: [
      {
        name: 'stub-node-zlib',
        setup(build) {
          build.onResolve({ filter: /^node:zlib$/ }, () => ({ path: 'zlib-stub', namespace: 'stub' }));
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export const constants = {};' +
              'export function gunzipSync() { throw new Error("gunzipSync is unavailable in browser virtual bash"); }' +
              'export function gzipSync() { throw new Error("gzipSync is unavailable in browser virtual bash"); }',
            loader: 'js',
          }));
        },
      },
    ],
    define: { 'process.env.NODE_ENV': '"production"' },
    outfile: path.join(distWeb, 'just-bash.browser.js'),
  });
  console.log('[build] Bundled lazy virtual Bash chunk: just-bash.browser.js');
}

// 6. Dynamic branding replacement helper for HTML
const BRAND_DESC = `${BRAND_NAME} — Pure frontend Web/PWA shell (${target.repository}) with direct CORS APIs, PT/PL v1 remote proxy, native ST/Luker backend mode, and parasitic host toggle.`;

function applyHtmlBranding(rawHtml, injectShim = false) {
  let out = rawHtml;
  out = out.replace(/<title>[^<]*<\/title>/i, `<title>${BRAND_NAME}</title>`);
  out = out.replace(/<base\s+href="\/"\s*>/i, '<base href="./">');
  out = out.replace(
    /(<meta\s+name=["'](?:description|application-name|apple-mobile-web-app-title)["']\s+content=["'])[^"']*(['"])/gi,
    (_m, pre, post) => `${pre}${/description/i.test(pre) ? BRAND_DESC : BRAND_NAME}${post}`,
  );
  out = out.replace(/(<meta\s+property=["']og:title["']\s+content=["'])[^"']*(['"])/gi, `$1${BRAND_NAME}$2`);
  out = out.replace(/(<meta\s+property=["']og:description["']\s+content=["'])[^"']*(['"])/gi, `$1${BRAND_DESC}$2`);

  if (!/name=["']description["']/i.test(out)) {
    out = out.replace(/<head>/i, `<head>\n    <meta name="description" content="${BRAND_DESC}">`);
  }
  if (!/name=["']apple-mobile-web-app-title["']/i.test(out)) {
    out = out.replace(/<head>/i, `<head>\n    <meta name="apple-mobile-web-app-title" content="${BRAND_NAME}">`);
  }
  if (!/name=["']application-name["']/i.test(out)) {
    out = out.replace(/<head>/i, `<head>\n    <meta name="application-name" content="${BRAND_NAME}">`);
  }
  if (injectShim && !out.includes('pureluker-shim.js')) {
    out = out.replace(/<head>/i, '<head>\n    <script src="./pureluker-shim.js"></script>');
  }
  return out;
}

const indexPath = path.join(distWeb, 'index.html');
fs.writeFileSync(indexPath, applyHtmlBranding(fs.readFileSync(indexPath, 'utf8'), true), 'utf8');

const loginPath = path.join(distWeb, 'login.html');
if (fs.existsSync(loginPath)) {
  fs.writeFileSync(loginPath, applyHtmlBranding(fs.readFileSync(loginPath, 'utf8'), false), 'utf8');
}

// 7. Patch dist/web/manifest.json dynamically for PureLuker PWA (with File Handling & Share Target)
const webManifestPath = path.join(distWeb, 'manifest.json');
if (fs.existsSync(webManifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(webManifestPath, 'utf8'));
  manifest.name = BRAND_NAME;
  manifest.short_name = BRAND_NAME;
  manifest.description = BRAND_DESC;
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
    params: {
      title: 'title',
      text: 'text',
      url: 'url',
    },
  };
  fs.writeFileSync(webManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

// 7b. Emit offline-capable Service Worker (network-first for HTML/shim, cache-first for static assets)
const swVersion = `${target.id}-${Date.now().toString(36)}`;
const swContent = `/* Auto-generated PureLuker Offline Service Worker (${swVersion}) */
const CACHE_NAME = 'pureluker-shell-${swVersion}';
const CORE_PRECACHE = ['./', './index.html', './manifest.json', './${SHIM_FILENAME}', './pureluker-backend.js', './pureluker-overlay.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_PRECACHE)).catch(() => {}),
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

  // Serve installed third-party frontend extensions straight from IndexedDB VFS so
  // native <script>, <link>, and dynamic import() never 404 on static hosts.
  if (url.pathname.includes('/scripts/extensions/third-party/')) {
    const marker = '/scripts/extensions/third-party/';
    const relExt = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(marker) + marker.length));
    const vfsKey = '/app/public/scripts/extensions/third-party/' + relExt;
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
      new Promise((resolve) => {
        const reqOpen = indexedDB.open('${DB_NAME}');
        reqOpen.onerror = () => resolve(fetch(req));
        reqOpen.onsuccess = () => {
          try {
            const db = reqOpen.result;
            if (!db.objectStoreNames.contains('vfs')) {
              db.close();
              resolve(fetch(req));
              return;
            }
            const tx = db.transaction('vfs', 'readonly');
            const getReq = tx.objectStore('vfs').get(vfsKey);
            getReq.onerror = () => { db.close(); resolve(fetch(req)); };
            getReq.onsuccess = () => {
              const rec = getReq.result;
              db.close();
              if (!rec || rec.kind !== 'file' || !rec.bytes) {
                resolve(fetch(req));
                return;
              }
              const body = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
              resolve(new Response(body, { status: 200, headers: { 'Content-Type': ctGuess } }));
            };
          } catch {
            resolve(fetch(req));
          }
        };
      }),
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
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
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
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    }),
  );
});
`;
fs.writeFileSync(path.join(distWeb, 'sw.js'), swContent, 'utf8');
console.log(`[build:${target.id}] Emitted offline Service Worker: sw.js (${swVersion})`);

// 8. Copy original Luker B&W vector silhouette icons (optional per target)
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

// 9. Generate single-source-of-truth Docs site and copy into dist/web/docs/
if (target.includeDocs !== false) {
  await generateDocsSite();
  if (fs.existsSync(docsSiteDir)) {
    fs.cpSync(docsSiteDir, path.join(distWeb, 'docs'), { recursive: true });
    console.log(`[build:${target.id}] Copied generated Luker-style docs site to ${path.relative(ROOT, distWeb)}/docs/`);
  }
}

// Ensure Luker's transparent background placeholder exists for static hosting
const bgDir = path.join(distWeb, 'backgrounds');
fs.mkdirSync(bgDir, { recursive: true });
fs.writeFileSync(
  path.join(bgDir, '__transparent.png'),
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=', 'base64'),
);

fs.writeFileSync(path.join(distWeb, '.nojekyll'), '', 'utf8');

const actPillPath = path.join(distWeb, 'scripts', 'activity-pill.js');
if (fs.existsSync(actPillPath)) {
  const txt = fs.readFileSync(actPillPath, 'utf8').replace(/['"]\.\.\/css\/activity-pill\.css['"]|['"]\/css\/activity-pill\.css['"]/g, "'css/activity-pill.css'");
  fs.writeFileSync(actPillPath, txt, 'utf8');
}
console.log('[build] PureLuker static Web/PWA + Docs build succeeded:', distWeb);
