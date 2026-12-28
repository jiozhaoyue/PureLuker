import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import ts from 'typescript';
import { loadTarget, ROOT } from './targets.mjs';

const IS_UNIFIED = process.argv.includes('--unified');
const target = loadTarget();
const distWeb = IS_UNIFIED ? path.join(ROOT, 'dist', 'unified') : target.outDirAbs;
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
const outName = IS_UNIFIED
  ? `PureLuker-${pkg.version}-singlefile-unified-${FLAVOR}.html`
  : target.id === 'luker'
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

// Optional heavy lazy-loaded chunks, redundant legacy fonts, and dev-only files excluded from default Lite single-file HTML.
// Pass --full or --flavor=full to embed everything for strictly air-gapped offline archives.
const OPTIONAL_HEAVY_RE = /^(?:(?:_assets\/f\/[^/]+\/)?(?:lib\/pdf\.worker\.min\.mjs|lib\/pdf\.min\.mjs|scripts\/extensions\/tts\/lib\/kokoro\.web\.js)|_assets\/lazy\.pdf(?:-worker)?-min\.[^/]+\.js|tiktoken\.browser\.js|just-bash\.browser\.js|pure-shim\.js|_assets\/asset-manifest\.json|AGENTS\.md|global\.d\.ts|jsconfig\.json|lib-bundle-(?:core|optional|codemirror)\.js|webfonts\/NotoSans(?:Mono)?\/.*|webfonts\/.*\.(?:woff|ttf))$/;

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

// Rewrite static ESM imports/exports and dynamic import() via TypeScript AST
// so blob: ESM modules resolve every nested import cleanly without fragile regex hacks.
function rewriteJsImports(relPath, code) {
  const sf = ts.createSourceFile(relPath, code, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
  const edits = [];

  const queueLiteralRewrite = (lit) => {
    const resolved = resolveVfsSpecifier(relPath, lit.text);
    if (!resolved) return;
    edits.push({
      start: lit.getStart(sf) + 1,
      end: lit.getEnd() - 1,
      text: `pl-vfs/${resolved}`,
    });
  };

  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      queueLiteralRewrite(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length >= 1) {
      const arg0 = node.arguments[0];
      if (ts.isStringLiteralLike(arg0)) {
        queueLiteralRewrite(arg0);
      } else {
        const start = arg0.getStart(sf);
        const end = arg0.getEnd();
        const expr = code.slice(start, end);
        if (!expr.includes('__PL_RESOLVE_IMPORT__')) {
          edits.push({
            start,
            end,
            text: `(globalThis.__PL_RESOLVE_IMPORT__||((x)=>x))(${expr})`,
          });
          return;
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  if (edits.length === 0) return code;
  edits.sort((a, b) => b.start - a.start);
  let out = code;
  let lastStart = Infinity;
  for (const edit of edits) {
    if (edit.end > lastStart) continue;
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
    lastStart = edit.start;
  }
  return out;
}

const entries = [];
const chunks = [];
let offset = 0;

for (const absPath of allAbsFiles) {
  const relPath = path.relative(distWeb, absPath).split(path.sep).join('/');
  const ext = path.extname(relPath).toLowerCase();
  let buf = fs.readFileSync(absPath);

  if ((ext === '.js' || ext === '.mjs') && relPath !== 'pureluker-shim.js' && relPath !== 'pure-shim.js' && relPath !== 'pureluker-backend.js') {
    const rewritten = rewriteJsImports(relPath, buf.toString('utf8'));
    buf = Buffer.from(rewritten, 'utf8');
  }

  entries.push([relPath, getMime(relPath), offset, buf.length]);
  chunks.push(buf);
  offset += buf.length;
}

// In Lite mode, provide empty stubs for excluded NotoSans stylesheet.css links so <link> never 404s.
if (!INCLUDE_OPTIONAL_HEAVY) {
  for (const cssRel of ['webfonts/NotoSans/stylesheet.css', 'webfonts/NotoSansMono/stylesheet.css']) {
    if (allRelSet.has(cssRel)) continue;
    const stub = Buffer.from('/* Excluded in Lite single-file build; system fonts used. */\n', 'utf8');
    entries.push([cssRel, 'text/css; charset=utf-8', offset, stub.length]);
    chunks.push(stub);
    offset += stub.length;
  }
}

const metaBuf = Buffer.from(JSON.stringify(entries), 'utf8');
const headerBuf = Buffer.alloc(4);
headerBuf.writeUInt32BE(metaBuf.length, 0);
const rawArchive = Buffer.concat([headerBuf, metaBuf, ...chunks]);
const gzArchive = zlib.gzipSync(rawArchive, { level: 9 });
const b64Payload = gzArchive.toString('base64');

const brandName = target.brandName || 'PureLuker';

const singleHtml = `<!DOCTYPE html>
<!--
  ${brandName} (Single-File ${FLAVOR === 'full' ? 'Full Offline' : 'Lite'} Edition)
  License: AGPL-3.0-only (full unmodified text & THIRD_PARTY_NOTICES.txt embedded in VFS)
  Corresponding Source: https://github.com/jiozhaoyue/PureLuker
  Upstream: https://github.com/${target.repository}
-->
<html data-theme-luminance="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, viewport-fit=cover, initial-scale=1">
<meta name="darkreader-lock">
<link rel="icon" href="data:,">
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
      if (/^(?:https?|file):/i.test(rawUrl)) {
        try {
          const u = new URL(rawUrl);
          if (u.protocol !== 'file:' && u.origin !== location.origin) return null;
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
        css = css.replace(/@import\\s+(['"])([^'"]+)\\1/g, (m, q, ref) => {
          const resolved = normPath(ref, cssDir);
          if (!resolved) return m;
          const u = getBlobUrl(resolved);
          return u ? '@import "' + u + '"' : m;
        });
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

    window.__PL_RESOLVE_IMPORT__ = (spec) => {
      try {
        const s = typeof spec === 'string' ? spec : String(spec);
        const hit = normPath(s);
        if (hit) return getBlobUrl(hit);
      } catch {}
      return spec;
    };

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

    // Intercept Worker(scriptURL) so web workers (e.g. object-patch-worker.js) resolve from VFS
    if (typeof window.Worker === 'function') {
      const OrigWorker = window.Worker;
      window.Worker = function(scriptURL, opts) {
        if (location.protocol === 'file:') {
          throw new DOMException('Workers are unavailable under file:// origin', 'SecurityError');
        }
        try {
          const hit = normPath(typeof scriptURL === 'string' ? scriptURL : String(scriptURL));
          if (hit) return new OrigWorker(getBlobUrl(hit), opts);
        } catch {}
        return new OrigWorker(scriptURL, opts);
      };
      window.Worker.prototype = OrigWorker.prototype;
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

    // Synchronously intercept DOM src/href assignments & setAttribute BEFORE the browser starts a network/file fetch
    function patchAttrProp(Ctor, prop) {
      const desc = Ctor && Ctor.prototype && Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
      if (!desc || !desc.set || !desc.get) return;
      Object.defineProperty(Ctor.prototype, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get() { return desc.get.call(this); },
        set(val) {
          try {
            const hit = normPath(String(val));
            if (hit) {
              desc.set.call(this, getBlobUrl(hit));
              return;
            }
          } catch {}
          desc.set.call(this, val);
        },
      });
    }
    patchAttrProp(HTMLLinkElement, 'href');
    patchAttrProp(HTMLScriptElement, 'src');
    patchAttrProp(HTMLImageElement, 'src');
    patchAttrProp(HTMLMediaElement, 'src');
    patchAttrProp(HTMLSourceElement, 'src');
    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      const lower = String(name).toLowerCase();
      if (
        (lower === 'href' && this.tagName === 'LINK') ||
        (lower === 'src' && (this.tagName === 'IMG' || this.tagName === 'SCRIPT' || this.tagName === 'AUDIO' || this.tagName === 'VIDEO' || this.tagName === 'SOURCE'))
      ) {
        try {
          const hit = normPath(String(value));
          if (hit) return origSetAttr.call(this, name, getBlobUrl(hit));
        } catch {}
      }
      if (lower === 'style' && typeof value === 'string' && value.includes('url(')) {
        return origSetAttr.call(this, name, rewriteCssUrls(value));
      }
      return origSetAttr.call(this, name, value);
    };

    // Rewrite CSS url(...) references in inline styles (e.g. backgrounds/__transparent.png)
    function rewriteCssUrls(val) {
      if (typeof val !== 'string' || !val.includes('url(')) return val;
      return val.replace(/url\\(\\s*(['"]?)([^'"\\)\\s]+)\\1\\s*\\)/g, (m, q, ref) => {
        const hit = normPath(ref);
        if (!hit) return m;
        const u = getBlobUrl(hit);
        return u ? 'url("' + u + '")' : m;
      });
    }
    const origSetProp = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function(prop, value, priority) {
      return origSetProp.call(this, prop, rewriteCssUrls(value), priority);
    };
    function rewriteHtmlVfsRefs(val) {
      if (typeof val !== 'string') return val;
      if (val.includes('src=') || val.includes('href=')) {
        val = val.replace(/\\b(src|href)=("([^"]+)"|'([^']+)')/gi, (m, attr, quoted, dval, sval) => {
          const raw = dval ?? sval;
          const hit = normPath(raw);
          if (!hit) return m;
          const u = getBlobUrl(hit);
          return u ? attr + '="' + u + '"' : m;
        });
      }
      if (val.includes('url(')) val = rewriteCssUrls(val);
      return val;
    }
    const styleProtos = [Object.getPrototypeOf(document.documentElement.style), CSSStyleDeclaration.prototype];
    const cssPropMap = [
      ['backgroundImage', 'background-image'],
      ['background-image', 'background-image'],
      ['background', 'background'],
      ['cssText', null],
    ];
    for (const sp of new Set(styleProtos)) {
      if (!sp) continue;
      for (const [jsProp, cssName] of cssPropMap) {
        const desc = Object.getOwnPropertyDescriptor(sp, jsProp);
        if (desc && desc.set && desc.get) {
          Object.defineProperty(sp, jsProp, {
            configurable: true,
            enumerable: desc.enumerable,
            get() { return desc.get.call(this); },
            set(val) { desc.set.call(this, rewriteCssUrls(val)); },
          });
        } else if (cssName) {
          try {
            Object.defineProperty(sp, jsProp, {
              configurable: true,
              enumerable: true,
              get() { return this.getPropertyValue(cssName); },
              set(val) { this.setProperty(cssName, rewriteCssUrls(val)); },
            });
          } catch {}
        }
      }
    }
    const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    if (innerHtmlDesc && innerHtmlDesc.set && innerHtmlDesc.get) {
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        enumerable: innerHtmlDesc.enumerable,
        get() { return innerHtmlDesc.get.call(this); },
        set(val) { innerHtmlDesc.set.call(this, rewriteHtmlVfsRefs(val)); },
      });
    }
    const origInsertAdj = Element.prototype.insertAdjacentHTML;
    if (origInsertAdj) {
      Element.prototype.insertAdjacentHTML = function(pos, html) {
        return origInsertAdj.call(this, pos, rewriteHtmlVfsRefs(html));
      };
    }
    const origCreateFrag = Range.prototype.createContextualFragment;
    if (origCreateFrag) {
      Range.prototype.createContextualFragment = function(html) {
        return origCreateFrag.call(this, rewriteHtmlVfsRefs(html));
      };
    }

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
        if ((node.getAttribute('type') || '').toLowerCase() === 'importmap') continue;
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
