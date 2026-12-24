import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstreamDir = process.env.PURELUKER_UPSTREAM_DIR || path.join(ROOT, '.upstream');
const upstreamPublic = path.join(upstreamDir, 'public');
const distDir = path.join(ROOT, 'dist');
const distWeb = path.join(distDir, 'web');
const distExt = path.join(distDir, 'extension');
const iconsDir = path.join(ROOT, 'assets', 'icons');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'upstream.lock.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const REPO_SLUG = process.env.GITHUB_REPOSITORY || 'jiozhaoyue/PureLuker';
const [REPO_OWNER, REPO_NAME] = REPO_SLUG.split('/');
const PAGES_BASE_URL = (
  process.env.PURELUKER_PAGES_URL || `https://${REPO_OWNER}.github.io/${REPO_NAME}/`
).replace(/\/+$/, '/');
const USERSCRIPT_RAW_URL = `https://github.com/${REPO_SLUG}/releases/download/latest/PureLuker.user.js`;
const USERSCRIPT_VERSION = `${pkg.version}.${lock.commit.slice(0, 7)}`;

if (!fs.existsSync(path.join(upstreamPublic, 'index.html'))) {
  throw new Error(`Upstream public/ not found at ${upstreamPublic}. Run npm run fetch-upstream first.`);
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distWeb, { recursive: true });
fs.mkdirSync(distExt, { recursive: true });

// 1. Copy upstream Luker public/ intact into dist/web/
fs.cpSync(upstreamPublic, distWeb, { recursive: true });

// 2. Bundle PureLuker TypeScript + Hono + idb shim into a single production bundle via esbuild
await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'shim', 'entry.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  outfile: path.join(distWeb, 'pureluker-shim.js'),
});

// 3. Patch dist/web/index.html (inject bundled shim first, relative base href, PureLuker title)
const indexPath = path.join(distWeb, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace(/<title>[^<]*<\/title>/i, '<title>PureLuker</title>');
html = html.replace(/<base\s+href="\/"\s*>/i, '<base href="./">');
const shimTag = '    <script src="./pureluker-shim.js"></script>\n';
if (!html.includes('pureluker-shim.js')) {
  html = html.replace(/<head>/i, `<head>\n${shimTag}`);
}
fs.writeFileSync(indexPath, html, 'utf8');

// 4. Patch dist/web/manifest.json
const webManifestPath = path.join(distWeb, 'manifest.json');
if (fs.existsSync(webManifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(webManifestPath, 'utf8'));
  manifest.name = 'PureLuker';
  manifest.short_name = 'PureLuker';
  manifest.start_url = './';
  fs.writeFileSync(webManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

// 5. Replace all Luker icons with PureLuker dark-silhouette icons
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

// 6. Compile Tampermonkey Userscript via esbuild (true isomorphic TS build)
const userscriptBanner = `// ==UserScript==
// @name         PureLuker
// @namespace    https://github.com/${REPO_SLUG}
// @version      ${USERSCRIPT_VERSION}
// @description  在 AI Studio 页内一键全屏热切 PureLuker（TypeScript + esbuild 同构编译，桌面/手机油猴通用，自动同步上游 Luker ${lock.tag}）
// @match        https://aistudio.google.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @downloadURL  ${USERSCRIPT_RAW_URL}
// @updateURL    ${USERSCRIPT_RAW_URL}
// @run-at       document-idle
// ==/UserScript==`;

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'launcher', 'userscript.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  banner: { js: userscriptBanner },
  define: { __PURELUKER_DEFAULT_URL__: JSON.stringify(PAGES_BASE_URL) },
  outfile: path.join(distDir, 'PureLuker.user.js'),
});
fs.copyFileSync(path.join(distDir, 'PureLuker.user.js'), path.join(distWeb, 'PureLuker.user.js'));

// 7. Compile MV3 Extension via esbuild (shares exact same TS launcher + offline web/)
fs.copyFileSync(path.join(ROOT, 'extension', 'manifest.json'), path.join(distExt, 'manifest.json'));
await Promise.all([
  esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'extension', 'background.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: path.join(distExt, 'background.js'),
  }),
  esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'launcher', 'mv3-content.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: path.join(distExt, 'content-launcher.js'),
  }),
]);
fs.mkdirSync(path.join(distExt, 'icons'), { recursive: true });
for (const sz of [16, 48, 128]) {
  fs.copyFileSync(path.join(iconsDir, `ext-${sz}.png`), path.join(distExt, 'icons', `ext-${sz}.png`));
}
fs.cpSync(distWeb, path.join(distExt, 'web'), { recursive: true });

console.log('[build] PureLuker TypeScript + Hono + esbuild build succeeded:');
console.log(`  - Static Web (Pages/Serverless/Docker): ${distWeb}`);
console.log(`  - Tampermonkey Userscript:              ${path.join(distDir, 'PureLuker.user.js')}`);
console.log(`  - MV3 Extension (offline + overlay):    ${distExt}`);
