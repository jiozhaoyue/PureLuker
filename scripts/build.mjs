import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { generateDocsSite } from './generate-docs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstreamDir = process.env.PURELUKER_UPSTREAM_DIR || path.join(ROOT, '.upstream');
const upstreamPublic = path.join(upstreamDir, 'public');
const upstreamNodeModules = path.join(upstreamDir, 'node_modules');
const distDir = path.join(ROOT, 'dist');
const distWeb = path.join(distDir, 'web');
const iconsDir = path.join(ROOT, 'assets', 'icons');
const docsSiteDir = path.join(ROOT, 'docs-site');

if (!fs.existsSync(path.join(upstreamPublic, 'index.html'))) {
  throw new Error(`Upstream public/ not found at ${upstreamPublic}. Run npm run fetch-upstream first.`);
}

// 0. Ensure upstream JS dependencies are installed (no native compilation needed)
if (!fs.existsSync(path.join(upstreamNodeModules, 'lodash'))) {
  console.log('[build] Installing upstream Luker frontend JS dependencies (--omit=dev --ignore-scripts)...');
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: upstreamDir,
    stdio: 'inherit',
  });
}

fs.rmSync(distDir, { recursive: true, force: true });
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
console.log('[build] Bundled upstream vendor modules:', vendorBuildResults.filter(Boolean).join(', '));

// 3. Rewrite root-relative static asset paths in dist/web (.js, .mjs, .css, .html)
const STATIC_PREFIXES =
  '(?:scripts/|lib/|css/|img/|webfonts/|locales/|assets/|data/|default-user/|docs/|lib\\.core\\.bundle\\.js|lib\\.optional\\.bundle\\.js|codemirror\\.bundle\\.js|script\\.js|lib\\.js|init\\.js|style\\.css)';

const SKIP_REWRITE = new Set([
  'pureluker-shim.js',
  'lib.core.bundle.js',
  'lib.optional.bundle.js',
  'codemirror.bundle.js',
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
    next = next.replace(jsDynamicPathRe, `$1${relPrefix}$2$3`);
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
      if (!raw.includes('Luker')) continue;
      const parsed = JSON.parse(raw);
      const next = replaceBrandInLocaleObject(parsed);
      const nextRaw = `${JSON.stringify(next, null, 2)}\n`;
      const beforeCount = (raw.match(/\bLuker\b/g) || []).length;
      const afterCount = (nextRaw.match(/\bLuker\b/g) || []).length;
      if (nextRaw !== raw) {
        fs.writeFileSync(full, nextRaw, 'utf8');
        localeFilesUpdated++;
        totalReplacements += Math.max(0, beforeCount - afterCount);
      }
    }
    console.log(`[build] Rebranded ${localeFilesUpdated} i18n locale files (${totalReplacements} brand tokens replaced, URLs & keys preserved).`);
  }
} finally {
  try {
    fs.rmSync(tmpBranding, { force: true });
  } catch {}
}

// 5. Bundle PureLuker TypeScript + Hono + idb shim into a single production bundle via esbuild
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'shim', 'entry.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  outfile: path.join(distWeb, 'pureluker-shim.js'),
});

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
const BRAND_NAME = 'PureLuker';
const BRAND_DESC = 'PureLuker — Pure frontend Web/PWA shell with direct CORS APIs, PT/PL v1 remote proxy, native ST/Luker backend mode, and generic Bridge protocol.';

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

// 7. Patch dist/web/manifest.json dynamically for PureLuker PWA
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
  fs.writeFileSync(webManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

// 8. Copy original Luker B&W vector silhouette icons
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

// 9. Generate single-source-of-truth Docs site and copy into dist/web/docs/
await generateDocsSite();
if (fs.existsSync(docsSiteDir)) {
  fs.cpSync(docsSiteDir, path.join(distWeb, 'docs'), { recursive: true });
  console.log('[build] Copied generated Luker-style docs site to dist/web/docs/');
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
