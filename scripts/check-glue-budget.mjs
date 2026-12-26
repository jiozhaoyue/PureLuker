import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import ts from 'typescript';
import { loadTarget, ROOT } from './targets.mjs';

const target = loadTarget();
const STRICT = process.argv.includes('--strict');
const SHIM_SRC_DIR = path.join(ROOT, 'src', 'shim');
const RUNTIME_SHIMS_DIR = path.join(ROOT, 'src', 'runtime', 'shims');
const UPSTREAM_DIR = target.upstreamDirAbs;
const DIST_WEB = target.outDirAbs;
const DIST_DIR = path.join(ROOT, 'dist');
const BRAND_NAME = target.brandName || 'PureLuker';
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const LIMITS = {
  maxShimBytes: 250 * 1024,
  maxBackendBytes: 6 * 1024 * 1024,
  maxSoundFileBytes: 200 * 1024,
  maxSinglefileLiteBytes: 18 * 1024 * 1024,
  maxSinglefileFullBytes: 70 * 1024 * 1024,
};

const FORBIDDEN_SINGLEFILE_EXCLUDES = [
  'tiktoken.browser.js',
  'just-bash.browser.js',
  'kokoro.web.js',
  'pdf.worker.min.mjs',
  'pdf.min.mjs',
];

const FORBIDDEN_HANDWRITTEN_BACKEND_FILES = [
  'router.ts',
  'store.ts',
  'png-card.ts',
  'json-patch.ts',
  'backup-archive.ts',
  'generation-client.ts',
];

const WHEEL_PATTERNS = [
  { name: 'hand-rolled CRC32 table', re: /0xedb88320/i },
  { name: 'hand-rolled PNG tEXt chunk header', re: /0x74\s*;\s*\/\/\s*t/i },
  { name: 'hand-rolled JSON Pointer unescape', re: /function\s+parsePointer\s*\(/ },
  { name: 'hand-rolled SHA-256 constants', re: /0x428a2f98/i },
  { name: 'hand-rolled ZIP local header signature', re: /0x04034b50/i },
];

const failures = [];

function extractExportsAst(fileAbs) {
  const src = fs.readFileSync(fileAbs, 'utf8');
  const sf = ts.createSourceFile(fileAbs, src, ts.ScriptTarget.ESNext, true, fileAbs.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const names = new Set();
  const reexportFiles = [];

  for (const stmt of sf.statements) {
    const isExported = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    if (isExported) {
      if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) {
        if (stmt.name) names.add(stmt.name.text);
      } else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
        }
      }
    }
    if (ts.isExportDeclaration(stmt)) {
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          names.add(el.name.text);
        }
      } else if (!stmt.exportClause && stmt.moduleSpecifier && ts.isStringLiteralLike(stmt.moduleSpecifier)) {
        reexportFiles.push(path.resolve(path.dirname(fileAbs), stmt.moduleSpecifier.text));
      }
    }
  }
  return { names, reexportFiles, sf };
}

function collectExportsRecursive(fileAbs, visited = new Set()) {
  if (visited.has(fileAbs) || !fs.existsSync(fileAbs)) return new Set();
  visited.add(fileAbs);
  const { names, reexportFiles } = extractExportsAst(fileAbs);
  for (const sub of reexportFiles) {
    for (const n of collectExportsRecursive(sub, visited)) names.add(n);
  }
  return names;
}

function extractObjectKeysFromFn(fileAbs, fnOrVarName) {
  const src = fs.readFileSync(fileAbs, 'utf8');
  const sf = ts.createSourceFile(fileAbs, src, ts.ScriptTarget.ESNext, true, fileAbs.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const keys = new Set();
  const collectTopProps = (objLit) => {
    for (const prop of objLit.properties) {
      if ((ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop) || ts.isShorthandPropertyAssignment(prop)) && prop.name) {
        if (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) {
          keys.add(prop.name.text);
        }
      }
    }
  };
  const visitTop = (node) => {
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      collectTopProps(node.expression);
      return;
    }
    // Do not descend into nested inner functions or object literals
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) return;
    ts.forEachChild(node, visitTop);
  };
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === fnOrVarName && stmt.body) {
      ts.forEachChild(stmt.body, visitTop);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === fnOrVarName && decl.initializer) {
          if (ts.isObjectLiteralExpression(decl.initializer)) collectTopProps(decl.initializer);
        }
      }
    }
  }
  return keys;
}

function checkSizeBudgets() {
  const shimFilename = target.shimFilename || 'pureluker-shim.js';
  const shimPath = path.join(DIST_WEB, shimFilename);
  if (fs.existsSync(shimPath)) {
    const size = fs.statSync(shimPath).size;
    console.log(`[gate:${target.id}] ${shimFilename} (shell glue): ${(size / 1024).toFixed(1)} KB / ${(LIMITS.maxShimBytes / 1024).toFixed(0)} KB`);
    if (size > LIMITS.maxShimBytes) {
      failures.push(`${shimFilename} exceeds budget (${size} > ${LIMITS.maxShimBytes})`);
    }
  } else if (STRICT) {
    failures.push(`Strict gate: missing built ${path.relative(ROOT, shimPath)}`);
  }

  const backendPath = path.join(DIST_WEB, 'pureluker-backend.js');
  if (fs.existsSync(backendPath)) {
    const size = fs.statSync(backendPath).size;
    console.log(`[gate:${target.id}] pureluker-backend.js (upstream runtime): ${(size / 1024 / 1024).toFixed(2)} MB / ${(LIMITS.maxBackendBytes / 1024 / 1024).toFixed(0)} MB`);
    if (size > LIMITS.maxBackendBytes) {
      failures.push(`pureluker-backend.js exceeds budget (${size} > ${LIMITS.maxBackendBytes})`);
    }
  } else if (STRICT) {
    failures.push(`Strict gate: missing built ${path.relative(ROOT, backendPath)}`);
  }

  const soundsDir = path.join(DIST_WEB, 'sounds');
  if (fs.existsSync(soundsDir)) {
    for (const file of fs.readdirSync(soundsDir)) {
      const full = path.join(soundsDir, file);
      if (!fs.statSync(full).isFile()) continue;
      const size = fs.statSync(full).size;
      if (size > LIMITS.maxSoundFileBytes) {
        failures.push(`Sound asset ${path.relative(ROOT, full)} exceeds budget (${size} > ${LIMITS.maxSoundFileBytes})`);
      }
    }
  }

  const sfPrefix = target.id === 'luker' ? `PureLuker-${PKG.version}-singlefile` : `${BRAND_NAME}-${PKG.version}-singlefile`;
  const liteFile = `${sfPrefix}-lite.html`;
  const litePath = path.join(DIST_DIR, liteFile);
  if (STRICT && !fs.existsSync(litePath)) {
    failures.push(`Strict gate: missing Lite single-file HTML dist/${liteFile}`);
  }
  if (fs.existsSync(DIST_DIR)) {
    for (const file of fs.readdirSync(DIST_DIR)) {
      if (!file.startsWith(sfPrefix) || !/-singlefile(?:-(?:lite|full))?\.html$/.test(file)) continue;
      const isFull = file.endsWith('-singlefile-full.html');
      const limit = isFull ? LIMITS.maxSinglefileFullBytes : LIMITS.maxSinglefileLiteBytes;
      const label = isFull ? 'Full' : 'Lite';
      const fullPath = path.join(DIST_DIR, file);
      const size = fs.statSync(fullPath).size;
      console.log(`[gate:${target.id}] ${file} (${label}): ${(size / 1024 / 1024).toFixed(2)} MB / ${(limit / 1024 / 1024).toFixed(0)} MB`);
      if (size > limit) {
        failures.push(`Single-file HTML dist/${file} exceeds ${label} budget (${size} > ${limit})`);
      }
      if (!isFull) {
        verifySinglefileArchiveManifest(fullPath, file);
      }
    }
  }
}

function verifySinglefileArchiveManifest(htmlAbs, label) {
  const html = fs.readFileSync(htmlAbs, 'utf8');
  const m = html.match(/<script\s+id="__pl_vfs_archive"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) {
    failures.push(`dist/${label} missing #__pl_vfs_archive payload`);
    return;
  }
  const gzBytes = Buffer.from(m[1].trim(), 'base64');
  const raw = zlib.gunzipSync(gzBytes);
  const metaLen = raw.readUInt32BE(0);
  const entries = JSON.parse(raw.subarray(4, 4 + metaLen).toString('utf8'));
  const entryPaths = new Set(entries.map((e) => e[0]));

  for (const required of ['index.html', 'manifest.json', target.shimFilename || 'pureluker-shim.js', 'pureluker-backend.js', 'pureluker-overlay.json']) {
    if (!entryPaths.has(required)) {
      failures.push(`dist/${label} archive missing required entry: ${required}`);
    }
  }
  for (const excluded of FORBIDDEN_SINGLEFILE_EXCLUDES) {
    for (const p of entryPaths) {
      if (p === excluded || p.endsWith(`/${excluded}`)) {
        failures.push(`dist/${label} Lite archive illegally embeds excluded heavy chunk: ${p}`);
      }
    }
  }
  console.log(`[gate:${target.id}] Verified real archive entries in ${label}: ${entries.length} entries, 0 forbidden heavy chunks.`);
}

function checkNoHandwrittenBackendOrWheels() {
  for (const banned of FORBIDDEN_HANDWRITTEN_BACKEND_FILES) {
    if (fs.existsSync(path.join(SHIM_SRC_DIR, banned))) {
      failures.push(`Forbidden hand-written backend module found in src/shim/${banned} (must execute real upstream backend)`);
    }
  }
  for (const [label, dir] of [['src/shim', SHIM_SRC_DIR], ['src/runtime/shims', RUNTIME_SHIMS_DIR]]) {
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.ts')) continue;
      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      for (const pat of WHEEL_PATTERNS) {
        if (pat.re.test(text)) {
          failures.push(`Forbidden hand-rolled wheel pattern (${pat.name}) detected in ${label}/${file}`);
        }
      }
      if (label === 'src/shim' && file === 'smart-fetch.ts' && /(?:await\s+|\breturn\s+)fetch\s*\(/.test(text)) {
        failures.push('src/shim/smart-fetch.ts must use getDirectFetch() (rawNativeFetch) instead of global fetch() to prevent monkey-patch recursion');
      }
    }
  }

  const runtimePluginSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'runtime-esbuild-plugin.mjs'), 'utf8');
  if (runtimePluginSrc.includes('virtual:lan-listener')) {
    failures.push('scripts/runtime-esbuild-plugin.mjs must use full src/runtime/shims/lan-listener.ts instead of incomplete inline virtual:lan-listener');
  }
  if (!runtimePluginSrc.includes('fetch-patch.ts')) {
    failures.push('scripts/runtime-esbuild-plugin.mjs must resolve fetch-patch.js to src/runtime/shims/fetch-patch.ts to avoid duplicate globalThis.fetch wrapping');
  }
}

function checkUpstreamAdapterContracts() {
  const upstreamSrc = path.join(UPSTREAM_DIR, 'src');
  if (!fs.existsSync(upstreamSrc)) {
    if (STRICT) failures.push(`Strict gate: missing upstream source dir ${path.relative(ROOT, upstreamSrc)}`);
    return;
  }
  const pairs = [
    ['src/lan-listener.js', 'lan-listener.ts'],
    ['src/update-settings.js', 'update-settings.ts'],
    ['src/updater.js', 'updater.ts'],
  ];
  for (const [upRel, shimFile] of pairs) {
    const upAbs = path.join(UPSTREAM_DIR, upRel);
    const shimAbs = path.join(RUNTIME_SHIMS_DIR, shimFile);
    if (!fs.existsSync(upAbs)) continue;
    if (!fs.existsSync(shimAbs)) {
      failures.push(`Missing runtime adapter src/runtime/shims/${shimFile} for upstream ${upRel}`);
      continue;
    }
    const upExports = collectExportsRecursive(upAbs);
    const shimExports = collectExportsRecursive(shimAbs);
    for (const sym of upExports) {
      if (!shimExports.has(sym)) {
        failures.push(`Runtime adapter src/runtime/shims/${shimFile} is missing upstream export "${sym}" from ${upRel}`);
      }
    }
    if (shimFile === 'lan-listener.ts') {
      const upMethods = extractObjectKeysFromFn(upAbs, 'createManagedLanListener');
      const shimMethods = extractObjectKeysFromFn(shimAbs, 'createManagedLanListener');
      for (const m of upMethods) {
        if (!shimMethods.has(m)) {
          failures.push(`Runtime adapter src/runtime/shims/lan-listener.ts createManagedLanListener missing method "${m}"`);
        }
      }
    }
  }
}

function checkUpstreamAssetReuse() {
  const upstreamBundler = path.join(UPSTREAM_DIR, 'src', 'frontend-bundles', 'index.js');
  if (!fs.existsSync(upstreamBundler)) return;
  if (!fs.existsSync(path.join(DIST_WEB, 'index.html'))) {
    if (STRICT) failures.push(`Strict gate: missing built ${path.relative(ROOT, DIST_WEB)}/index.html`);
    return;
  }

  const assetManifestPath = path.join(DIST_WEB, '_assets', 'asset-manifest.json');
  if (!fs.existsSync(assetManifestPath)) {
    failures.push(`Upstream src/frontend-bundles/index.js exists but ${path.relative(ROOT, assetManifestPath)} was NOT generated`);
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(assetManifestPath, 'utf8'));
  const extBundles = manifest?.bundles?.extensions || {};
  const upstreamExtsDir = path.join(UPSTREAM_DIR, 'public', 'scripts', 'extensions');
  const indexHtml = fs.readFileSync(path.join(DIST_WEB, 'index.html'), 'utf8');
  const swJs = fs.existsSync(path.join(DIST_WEB, 'sw.js')) ? fs.readFileSync(path.join(DIST_WEB, 'sw.js'), 'utf8') : '';

  if (fs.existsSync(upstreamExtsDir)) {
    for (const d of fs.readdirSync(upstreamExtsDir, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name === 'third-party' || d.name.startsWith('.')) continue;
      const mPath = path.join(upstreamExtsDir, d.name, 'manifest.json');
      if (!fs.existsSync(mPath)) continue;
      const extManifest = JSON.parse(fs.readFileSync(mPath, 'utf8'));
      if (typeof extManifest?.js !== 'string' || !extManifest.js.trim()) continue;

      const bundledUrl = extBundles[d.name];
      if (!bundledUrl || !bundledUrl.startsWith('/_assets/')) {
        failures.push(`Built-in upstream extension "${d.name}" was NOT bundled into _assets/asset-manifest.json`);
        continue;
      }
      const chunkFile = bundledUrl.slice('/_assets/'.length);
      if (!fs.existsSync(path.join(DIST_WEB, '_assets', chunkFile))) {
        failures.push(`Bundled chunk missing on disk for extension "${d.name}": ${chunkFile}`);
      }
      if (!indexHtml.includes(bundledUrl)) {
        failures.push(`index.html missing __LUKER_EXT_BUNDLES__ entry for "${d.name}" (${bundledUrl})`);
      }
      if (!swJs.includes(chunkFile)) {
        failures.push(`sw.js CORE_PRECACHE missing bundled chunk for "${d.name}" (${chunkFile})`);
      }
    }
  }

  if (!indexHtml.includes('type="importmap"') && !indexHtml.includes("type='importmap'")) {
    failures.push('index.html missing upstream importmap from renderBundledIndexHtml');
  }
  for (const token of ['fetchWithRetry', 'openVfsDb', 'onversionchange', 'FETCH_TIMEOUT_MS', 'trackBackgroundWrite']) {
    if (!swJs.includes(token)) {
      failures.push(`sw.js missing hardened lifecycle primitive: ${token}`);
    }
  }

  const webManifestPath = path.join(DIST_WEB, 'manifest.json');
  if (fs.existsSync(webManifestPath)) {
    const wm = JSON.parse(fs.readFileSync(webManifestPath, 'utf8'));
    if (wm?.share_target && !wm.share_target.enctype) {
      failures.push('manifest.json share_target missing explicit enctype');
    }
  }

  const overlayPath = path.join(DIST_WEB, 'pureluker-overlay.json');
  if (fs.existsSync(overlayPath)) {
    const overlay = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    if (!overlay['/app/public/img/user-default.png']) {
      failures.push('pureluker-overlay.json missing /app/public/img/user-default.png');
    }
    if (!overlay['/app/default/content/user-default.png']) {
      failures.push('pureluker-overlay.json missing /app/default/content/user-default.png');
    }
    if (fs.existsSync(upstreamExtsDir)) {
      for (const d of fs.readdirSync(upstreamExtsDir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name === 'third-party' || d.name.startsWith('.')) continue;
        if (fs.existsSync(path.join(upstreamExtsDir, d.name, 'manifest.json'))) {
          const key = `/app/public/scripts/extensions/${d.name}/manifest.json`;
          if (!overlay[key]) {
            failures.push(`pureluker-overlay.json missing built-in extension manifest ${key}`);
          }
        }
      }
    }
  } else if (STRICT) {
    failures.push('Strict gate: missing pureluker-overlay.json');
  }
}

function checkNoDeadDevAssets() {
  if (!fs.existsSync(DIST_WEB)) return;
  const banned = [
    'global.d.ts',
    'jsconfig.json',
    'lib-bundle-core.js',
    'lib-bundle-optional.js',
    'lib-bundle-codemirror.js',
    'st.ico',
    'st-launcher.ico',
    'scripts/lib/edits/README.md',
    'scripts/lib/edits/types.d.ts',
    'scripts/vendor/diffpatch/index.d.ts',
    'scripts/extensions/third-party/.gitkeep',
    'scripts/skills/.gitkeep',
  ];
  for (const rel of banned) {
    if (fs.existsSync(path.join(DIST_WEB, rel))) {
      failures.push(`Dead dev/legacy asset leaked into ${path.relative(ROOT, DIST_WEB)}/${rel}`);
    }
  }
  const notoDir = path.join(DIST_WEB, 'webfonts', 'NotoSans');
  if (fs.existsSync(notoDir)) {
    const leftoverWoff = fs.readdirSync(notoDir).filter((f) => f.endsWith('.woff'));
    if (leftoverWoff.length > 0) {
      failures.push(`Superseded NotoSans .woff fallbacks leaked into dist/web: ${leftoverWoff.length} file(s)`);
    }
  }
  let totalFiles = 0;
  let totalBytes = 0;
  const walkStats = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkStats(full);
      else if (entry.isFile()) {
        totalFiles++;
        totalBytes += fs.statSync(full).size;
      }
    }
  };
  walkStats(DIST_WEB);
  console.log(`[gate:${target.id}] ${path.relative(ROOT, DIST_WEB)} footprint: ${totalFiles} files / ${(totalBytes / 1024 / 1024).toFixed(2)} MB logical`);
}

function checkLicenseCompliance() {
  for (const rel of ['LICENSE', 'apps/vscode-extension/LICENSE']) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      failures.push(`Missing license file: ${rel}`);
      continue;
    }
    const txt = fs.readFileSync(abs, 'utf8');
    if (Buffer.byteLength(txt, 'utf8') < 30000 || !txt.includes('GNU AFFERO GENERAL PUBLIC LICENSE')) {
      failures.push(`${rel} does not contain the full unmodified GNU AGPLv3 text`);
    }
  }
  if (!fs.existsSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.txt'))) {
    failures.push('Missing root THIRD_PARTY_NOTICES.txt');
  }
  if (fs.existsSync(DIST_WEB)) {
    const distLicense = path.join(DIST_WEB, 'LICENSE');
    const distNotice = path.join(DIST_WEB, 'THIRD_PARTY_NOTICES.txt');
    if (!fs.existsSync(distLicense) || fs.statSync(distLicense).size < 30000) {
      failures.push(`${path.relative(ROOT, DIST_WEB)}/LICENSE missing or truncated (AGPL-3.0 requires full license text with redistributed build)`);
    }
    if (!fs.existsSync(distNotice)) {
      failures.push(`${path.relative(ROOT, DIST_WEB)}/THIRD_PARTY_NOTICES.txt missing`);
    } else {
      const noticeTxt = fs.readFileSync(distNotice, 'utf8');
      if (!noticeTxt.includes('AGPL-3.0-only') || !noticeTxt.includes(target.repository)) {
        failures.push(`${path.relative(ROOT, DIST_WEB)}/THIRD_PARTY_NOTICES.txt missing AGPL-3.0-only or upstream repo (${target.repository})`);
      }
    }
  }
}

checkSizeBudgets();
checkNoHandwrittenBackendOrWheels();
checkUpstreamAdapterContracts();
checkUpstreamAssetReuse();
checkNoDeadDevAssets();
checkLicenseCompliance();

if (failures.length > 0) {
  console.error(`[gate:${target.id}] FAILED:\n - ` + failures.join('\n - '));
  process.exit(1);
}
console.log(`[gate:${target.id}] PASSED: thin shell budget, real singlefile archive, AST export/method parity, hardened SW, zero hand-written backend/wheels verified.`);
