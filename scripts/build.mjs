import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';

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
//    so the site works cleanly on ANY subpath (e.g. GitHub Pages /PureLuker/) as well as root /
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
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const jsImportRe = new RegExp(
  `((?:from|import)\\s*\\(?\\s*['"\`])\\/(${STATIC_PREFIXES}[^'"\`]*['"\`])`,
  'g',
);
const jsDynamicPathRe = new RegExp(
  `(['"\`])\\/(${STATIC_PREFIXES}[^'"\`\\n]*\\.(?:js|mjs|css|json|png|jpg|jpeg|webp|svg|woff2?|ttf|wasm|html))(['"\`])`,
  'g',
);
const cssUrlRe = new RegExp(
  `(url\\(\\s*['"]?|@import\\s+['"])\\/(${STATIC_PREFIXES}[^'")\\s]+)`,
  'g',
);
const htmlAttrRe = new RegExp(
  `((?:href|src)=["'])\\/(${STATIC_PREFIXES}[^"']+)`,
  'g',
);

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

// 4. Bundle PureLuker TypeScript + Hono + idb shim into a single production bundle via esbuild
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'shim', 'entry.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  outfile: path.join(distWeb, 'pureluker-shim.js'),
});

// 5. Dynamic branding replacement helper (replaces upstream title/meta/description without breaking JS/CSS identifiers)
const BRAND_NAME = 'PureLuker';
const BRAND_DESC = 'PureLuker — Browser-native frontend with optional remote backend proxy and AIStudioBridge support.';

function applyHtmlBranding(rawHtml, injectShim = false) {
  let out = rawHtml;
  out = out.replace(/<title>[^<]*<\/title>/i, `<title>${BRAND_NAME}</title>`);
  out = out.replace(/<base\s+href="\/"\s*>/i, '<base href="./">');
  out = out.replace(
    /(<meta\s+name=["'](?:description|application-name|apple-mobile-web-app-title)["']\s+content=["'])[^"']*(['"])/gi,
    (_m, pre, post) => `${pre}${/description/i.test(pre) ? BRAND_DESC : BRAND_NAME}${post}`,
  );
  out = out.replace(
    /(<meta\s+property=["']og:title["']\s+content=["'])[^"']*(['"])/gi,
    `$1${BRAND_NAME}$2`,
  );
  out = out.replace(
    /(<meta\s+property=["']og:description["']\s+content=["'])[^"']*(['"])/gi,
    `$1${BRAND_DESC}$2`,
  );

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

// 6. Patch dist/web/manifest.json dynamically for PureLuker PWA
const webManifestPath = path.join(distWeb, 'manifest.json');
if (fs.existsSync(webManifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(webManifestPath, 'utf8'));
  manifest.name = BRAND_NAME;
  manifest.short_name = BRAND_NAME;
  manifest.description = BRAND_DESC;
  manifest.start_url = './';
  manifest.scope = './';
  manifest.background_color = '#15171A';
  manifest.theme_color = '#15171A';
  fs.writeFileSync(webManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

// 7. Use original Luker B&W vector silhouette icons (exact polarity, zero gradients/inversion)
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

// 8. Copy static Docs site into dist/web/docs/
if (fs.existsSync(docsSiteDir)) {
  fs.cpSync(docsSiteDir, path.join(distWeb, 'docs'), { recursive: true });
  console.log('[build] Copied docs site to dist/web/docs/');
}

// Ensure Luker's transparent background placeholder exists for static hosting
const bgDir = path.join(distWeb, 'backgrounds');
fs.mkdirSync(bgDir, { recursive: true });
fs.writeFileSync(
  path.join(bgDir, '__transparent.png'),
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=', 'base64'),
);

// Add .nojekyll so GitHub Pages serves everything cleanly
fs.writeFileSync(path.join(distWeb, '.nojekyll'), '', 'utf8');

// Rewrite dynamic stylesheet/asset hrefs like `= '/css/...'` in JS modules
const actPillPath = path.join(distWeb, 'scripts', 'activity-pill.js');
if (fs.existsSync(actPillPath)) {
  const txt = fs.readFileSync(actPillPath, 'utf8').replace(/['"]\.\.\/css\/activity-pill\.css['"]|['"]\/css\/activity-pill\.css['"]/g, "'css/activity-pill.css'");
  fs.writeFileSync(actPillPath, txt, 'utf8');
}
console.log('[build] PureLuker static Web/PWA + Docs build succeeded:', distWeb);
