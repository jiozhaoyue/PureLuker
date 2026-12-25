import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadTarget, ROOT } from './targets.mjs';

const target = loadTarget();
const distWeb = target.outDirAbs;
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const flavorArgEq = process.argv.find((a) => a.startsWith('--flavor='));
const flavorArgIdx = process.argv.indexOf('--flavor');
const flavorVal = flavorArgEq
  ? flavorArgEq.slice('--flavor='.length).trim().toLowerCase()
  : flavorArgIdx !== -1 && process.argv[flavorArgIdx + 1]
    ? String(process.argv[flavorArgIdx + 1]).trim().toLowerCase()
    : '';
const INCLUDE_OPTIONAL_HEAVY = process.argv.includes('--full') || flavorVal === 'full';
const FLAVOR = INCLUDE_OPTIONAL_HEAVY ? 'full' : 'lite';
const outName = target.id === 'luker'
  ? `PureLuker-${pkg.version}-singlefile-${FLAVOR}.html`
  : `${target.brandName || target.id}-${pkg.version}-singlefile-${FLAVOR}.html`;
const outPath = path.join(ROOT, 'dist', outName);

if (!fs.existsSync(path.join(distWeb, 'index.html'))) {
  throw new Error(`dist/web/index.html not found at ${distWeb}. Run npm run build first.`);
}

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function getMime(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function walkAllFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkAllFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function normalizePosix(p) {
  return path.posix.normalize(p).replace(/^\/+/, '').replace(/^\.\//, '');
}

// Optional heavy lazy-loaded chunks & redundant legacy font fallbacks excluded from default Lite single-file HTML.
// Pass --full or --flavor=full to embed everything for strictly air-gapped offline archives.
const OPTIONAL_HEAVY_RE = /^(?:tiktoken\.browser\.js|just-bash\.browser\.js|pure-shim\.js|scripts\/extensions\/tts\/lib\/kokoro\.web\.js|lib\/pdf\.worker\.min\.mjs|lib\/pdf\.min\.mjs|webfonts\/.*\.(?:woff|ttf))$/;

const allAbsFiles = walkAllFiles(distWeb)
  .sort()
  .filter((absPath) => {
    if (INCLUDE_OPTIONAL_HEAVY) return true;
    const relPath = path.relative(distWeb, absPath).split(path.sep).join('/');
    return !OPTIONAL_HEAVY_RE.test(relPath);
  });
const excludedCount = walkAllFiles(distWeb).length - allAbsFiles.length;
if (excludedCount > 0) {
  console.log(`[build-singlefile:${target.id}] Lite mode: excluded ${excludedCount} optional lazy heavy chunks (pass --full to embed all).`);
}
const allRelSet = new Set(
  allAbsFiles.map((f) => path.relative(distWeb, f).split(path.sep).join('/')),
);

function resolveVfsSpecifier(fromRel, spec) {
  if (!spec || /^(?:https?:|data:|blob:|mailto:|javascript:|#)/i.test(spec)) return null;
  const cleanSpec = spec.split(/[?#]/)[0];
  let candidate;
  if (cleanSpec.startsWith('/')) {
    candidate = normalizePosix(cleanSpec);
  } else if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    const baseDir = path.posix.dirname(fromRel);
    candidate = normalizePosix(path.posix.join(baseDir === '.' ? '' : baseDir, cleanSpec));
  } else {
    candidate = normalizePosix(cleanSpec);
  }
  if (allRelSet.has(candidate)) return candidate;
  if (allRelSet.has(candidate + '.js')) return candidate + '.js';
  if (allRelSet.has(candidate + '.mjs')) return candidate + '.mjs';
  return null;
}

// Dynamically rewrite static ESM imports/exports to canonical "pl-vfs/<rel>" specifiers
// so blob: ESM modules resolve every nested import cleanly via <script type="importmap">.
const STATIC_IMPORT_RE = /(\b(?:import|export)\s+(?:[^'"`]*?\s+from\s+)?)(['"])([^'"\n]+)\2/g;
const DYNAMIC_IMPORT_RE = /(\bimport\s*\(\s*)(['"])([^'"\n]+)\2(\s*\))/g;

function rewriteJsImports(relPath, code) {
  let out = code.replace(STATIC_IMPORT_RE, (full, pre, quote, spec) => {
    const resolved = resolveVfsSpecifier(relPath, spec);
    if (!resolved) return full;
    return `${pre}${quote}pl-vfs/${resolved}${quote}`;
  });
  out = out.replace(DYNAMIC_IMPORT_RE, (full, pre, quote, spec, post) => {
    const resolved = resolveVfsSpecifier(relPath, spec);
    if (!resolved) return full;
    return `${pre}${quote}pl-vfs/${resolved}${quote}${post}`;
  });
  return out;
}

const entries = [];
const chunks = [];
let offset = 0;

for (const absPath of allAbsFiles) {
  const relPath = path.relative(distWeb, absPath).split(path.sep).join('/');
  const ext = path.extname(relPath).toLowerCase();
  let buf = fs.readFileSync(absPath);

  if ((ext === '.js' || ext === '.mjs') && relPath !== 'pureluker-shim.js' && relPath !== 'pure-shim.js') {
    const rewritten = rewriteJsImports(relPath, buf.toString('utf8'));
    buf = Buffer.from(rewritten, 'utf8');
  }

  entries.push([relPath, getMime(relPath), offset, buf.length]);
  chunks.push(buf);
  offset += buf.length;
}

const metaBuf = Buffer.from(JSON.stringify(entries), 'utf8');
const headerBuf = Buffer.alloc(4);
headerBuf.writeUInt32BE(metaBuf.length, 0);
const rawArchive = Buffer.concat([headerBuf, metaBuf, ...chunks]);
const gzArchive = zlib.gzipSync(rawArchive, { level: 9 });
const b64Payload = gzArchive.toString('base64');

const brandName = target.brandName || 'PureLuker';

const singleHtml = `<!DOCTYPE html>
<html data-theme-luminance="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, viewport-fit=cover, initial-scale=1">
<meta name="darkreader-lock">
<title>${brandName} (Single-File ${FLAVOR === 'full' ? 'Full Offline' : 'Lite'} Edition)</title>
<style id="__pl_sf_splash_style">
html,body{margin:0;padding:0;background:#1a1a1e;color:#e4e4e7;font-family:system-ui,-apple-system,sans-serif;}
#__pl_sf_splash{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#1a1a1e;z-index:2147483647;}
#__pl_sf_bar{width:260px;height:6px;background:#2d2d35;border-radius:999px;overflow:hidden;}
#__pl_sf_fill{width:15%;height:100%;background:#7c9cff;transition:width .2s ease;}
#__pl_sf_status{font-size:13px;color:#a1a1aa;}
</style>
</head>
<body>
<div id="__pl_sf_splash">
  <div style="font-size:18px;font-weight:600;letter-spacing:.4px;">${brandName}</div>
  <div id="__pl_sf_bar"><div id="__pl_sf_fill"></div></div>
  <div id="__pl_sf_status">Decompressing embedded full VFS (${entries.length} files)...</div>
</div>
<script id="__pl_vfs_archive" type="application/octet-stream">${b64Payload}</script>
<script>
(async () => {
  const fill = document.getElementById('__pl_sf_fill');
  const statusEl = document.getElementById('__pl_sf_status');
  const setProgress = (pct, msg) => {
    if (fill) fill.style.width = pct + '%';
    if (statusEl) statusEl.textContent = msg;
  };

  try {
    setProgress(25, 'Decoding embedded gzip archive...');
    const b64 = document.getElementById('__pl_vfs_archive').textContent.trim();
    const binStr = atob(b64);
    const gzBytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) gzBytes[i] = binStr.charCodeAt(i);

    setProgress(45, 'Inflating full VFS via native DecompressionStream...');
    const ds = new DecompressionStream('gzip');
    const decompressedBuf = await new Response(new Blob([gzBytes]).stream().pipeThrough(ds)).arrayBuffer();
    const raw = new Uint8Array(decompressedBuf);
    const metaLen = new DataView(decompressedBuf).getUint32(0, false);
    const metaJson = new TextDecoder().decode(raw.subarray(4, 4 + metaLen));
    const entries = JSON.parse(metaJson);
    const dataStart = 4 + metaLen;

    const vfs = new Map();
    for (const [relPath, mime, off, len] of entries) {
      vfs.set(relPath, { mime, bytes: raw.subarray(dataStart + off, dataStart + off + len), blobUrl: null });
    }
    window.__PL_SINGLEFILE_VFS__ = vfs;

    function normPath(rawUrl, baseDir = '') {
      if (!rawUrl || typeof rawUrl !== 'string') return null;
      if (/^(?:data:|blob:|mailto:|javascript:|#)/i.test(rawUrl)) return null;
      let pathname = rawUrl;
      if (/^https?:/i.test(rawUrl)) {
        try {
          const u = new URL(rawUrl);
          if (u.origin !== location.origin) return null;
          pathname = u.pathname;
        } catch { return null; }
      }
      pathname = pathname.split(/[?#]/)[0];
      const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
      const parts = pathname.startsWith('/') ? [] : [...baseParts];
      for (const seg of pathname.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') parts.pop();
        else parts.push(seg);
      }
      const joined = parts.join('/');
      if (vfs.has(joined)) return joined;
      // Strip current page subpath prefix if deployed under /subpath/
      const dirPrefix = location.pathname.replace(/[^/]*$/, '').replace(/^\\/+/, '');
      if (dirPrefix && joined.startsWith(dirPrefix)) {
        const stripped = joined.slice(dirPrefix.length);
        if (vfs.has(stripped)) return stripped;
      }
      return null;
    }

    function getBlobUrl(relPath) {
      const rec = vfs.get(relPath);
      if (!rec) return null;
      if (rec.blobUrl) return rec.blobUrl;
      if (rec.mime.startsWith('text/css')) {
        const cssDir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
        let css = new TextDecoder().decode(rec.bytes);
        css = css.replace(/url\\(\\s*(['"]?)([^'"\\)\\s]+)\\1\\s*\\)/g, (m, q, ref) => {
          const resolved = normPath(ref, cssDir);
          if (!resolved) return m;
          const u = getBlobUrl(resolved);
          return u ? 'url("' + u + '")' : m;
        });
        rec.blobUrl = URL.createObjectURL(new Blob([css], { type: rec.mime }));
      } else {
        rec.blobUrl = URL.createObjectURL(new Blob([rec.bytes], { type: rec.mime }));
      }
      return rec.blobUrl;
    }

    setProgress(70, 'Building dynamic ESM import map & VFS interceptors...');
    const importMap = { imports: {} };
    for (const [relPath, rec] of vfs.entries()) {
      if (rec.mime.includes('javascript')) {
        const u = getBlobUrl(relPath);
        importMap.imports['pl-vfs/' + relPath] = u;
        importMap.imports['./' + relPath] = u;
        importMap.imports['/' + relPath] = u;
      }
    }

    // Intercept fetch & XHR for all VFS static assets (API routes fall through to pureluker-shim.js)
    const origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      try {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || '';
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        if (method === 'GET' || method === 'HEAD') {
          const hit = normPath(urlStr);
          if (hit) {
            const rec = vfs.get(hit);
            return Promise.resolve(new Response(method === 'HEAD' ? null : rec.bytes, {
              status: 200,
              headers: { 'Content-Type': rec.mime }
            }));
          }
        }
      } catch {}
      return origFetch(input, init);
    };

    const origXhrOpen = XMLHttpRequest.prototype.open;
    const origXhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      try {
        const hit = (String(method).toUpperCase() === 'GET') ? normPath(String(url)) : null;
        if (hit) {
          return origXhrOpen.call(this, method, getBlobUrl(hit), ...rest);
        }
      } catch {}
      return origXhrOpen.call(this, method, url, ...rest);
    };

    // Observe dynamically inserted <img src>, <link href>, <script src> for VFS resolution
    function rewriteElement(el) {
      if (!el || el.nodeType !== 1) return;
      if (el.tagName === 'IMG' || el.tagName === 'AUDIO' || el.tagName === 'VIDEO' || el.tagName === 'SOURCE') {
        const s = el.getAttribute('src');
        const hit = normPath(s);
        if (hit) el.setAttribute('src', getBlobUrl(hit));
      } else if (el.tagName === 'LINK') {
        const h = el.getAttribute('href');
        const hit = normPath(h);
        if (hit) el.setAttribute('href', getBlobUrl(hit));
      } else if (el.tagName === 'SCRIPT' && el.hasAttribute('src')) {
        const s = el.getAttribute('src');
        const hit = normPath(s);
        if (hit) el.setAttribute('src', getBlobUrl(hit));
      }
    }
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') rewriteElement(m.target);
        else for (const n of m.addedNodes) {
          rewriteElement(n);
          if (n.querySelectorAll) n.querySelectorAll('img[src],link[href],audio[src],source[src]').forEach(rewriteElement);
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });

    setProgress(88, 'Hydrating PureLuker DOM & modules...');
    const indexRec = vfs.get('index.html');
    const indexHtml = new TextDecoder().decode(indexRec.bytes);
    const parsed = new DOMParser().parseFromString(indexHtml, 'text/html');

    // Inject importmap BEFORE any module script runs
    const imScript = document.createElement('script');
    imScript.type = 'importmap';
    imScript.textContent = JSON.stringify(importMap);
    document.head.appendChild(imScript);

    // Copy head non-script elements (styles, meta, links)
    const scriptsToRun = [];
    for (const node of Array.from(parsed.head.children)) {
      if (node.tagName === 'BASE') continue;
      if (node.tagName === 'SCRIPT') {
        scriptsToRun.push(node);
        continue;
      }
      const clone = document.importNode(node, true);
      rewriteElement(clone);
      document.head.appendChild(clone);
    }

    // Copy body content while extracting scripts to preserve execution order
    const bodyFrag = document.createDocumentFragment();
    for (const node of Array.from(parsed.body.childNodes)) {
      if (node.nodeType === 1 && node.tagName === 'SCRIPT') {
        scriptsToRun.push(node);
        continue;
      }
      const clone = document.importNode(node, true);
      if (clone.nodeType === 1) {
        rewriteElement(clone);
        clone.querySelectorAll('script').forEach((s) => {
          scriptsToRun.push(s.cloneNode(true));
          s.remove();
        });
        clone.querySelectorAll('img[src],link[href],audio[src],source[src]').forEach(rewriteElement);
      }
      bodyFrag.appendChild(clone);
    }
    document.body.appendChild(bodyFrag);
    document.title = parsed.title || '${brandName}';

    // Remove raw base64 archive node to free DOM memory
    document.getElementById('__pl_vfs_archive')?.remove();

    // Execute scripts sequentially in exact original order
    for (const origScript of scriptsToRun) {
      const s = document.createElement('script');
      for (const attr of Array.from(origScript.attributes)) {
        if (attr.name === 'src') {
          const hit = normPath(attr.value);
          s.src = hit ? getBlobUrl(hit) : attr.value;
        } else {
          s.setAttribute(attr.name, attr.value);
        }
      }
      if (!origScript.hasAttribute('src')) {
        s.textContent = origScript.textContent || '';
      }
      if (s.src) {
        await new Promise((resolve) => {
          s.onload = resolve;
          s.onerror = resolve;
          document.body.appendChild(s);
        });
      } else {
        document.body.appendChild(s);
      }
    }

    document.getElementById('__pl_sf_splash')?.remove();
    document.getElementById('__pl_sf_splash_style')?.remove();
    window.__PL_SINGLEFILE_READY__ = true;
  } catch (err) {
    setProgress(100, 'Boot error: ' + String(err));
    console.error('[PureLuker Single-File] Boot failed:', err);
  }
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, singleHtml, 'utf8');
const rawMB = (rawArchive.length / 1024 / 1024).toFixed(2);
const gzMB = (gzArchive.length / 1024 / 1024).toFixed(2);
const htmlMB = (Buffer.byteLength(singleHtml, 'utf8') / 1024 / 1024).toFixed(2);
console.log(`[build-singlefile:${target.id}] Packed ${entries.length} files (${rawMB} MB raw -> ${gzMB} MB gzip -> ${htmlMB} MB HTML): ${outPath}`);
