import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstreamDir = process.env.PURELUKER_UPSTREAM_DIR || path.join(ROOT, '.upstream');
const upstreamPublic = path.join(upstreamDir, 'public');
const distWeb = path.join(ROOT, 'dist', 'web');
const distExt = path.join(ROOT, 'dist', 'extension');
const iconsDir = path.join(ROOT, 'assets', 'icons');
const shimDir = path.join(ROOT, 'shim');

if (!fs.existsSync(path.join(upstreamPublic, 'index.html'))) {
  throw new Error(`Upstream public/ not found at ${upstreamPublic}. Run npm run fetch-upstream first.`);
}

fs.rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true });
fs.mkdirSync(distWeb, { recursive: true });
fs.mkdirSync(distExt, { recursive: true });

// 1. Copy upstream Luker public/ intact into dist/web/
fs.cpSync(upstreamPublic, distWeb, { recursive: true });

// 2. Copy PureLuker shim modules into dist/web/pureluker-shim/
const shimOutDir = path.join(distWeb, 'pureluker-shim');
fs.mkdirSync(shimOutDir, { recursive: true });
for (const file of ['idb-store.js', 'bridge-client.js', 'router.js', 'entry.js']) {
  fs.copyFileSync(path.join(shimDir, file), path.join(shimOutDir, file));
}

// 3. Patch dist/web/index.html (inject shim first, relative base href, PureLuker title)
const indexPath = path.join(distWeb, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace(/<title>[^<]*<\/title>/i, '<title>PureLuker</title>');
html = html.replace(/<base\s+href="\/"\s*>/i, '<base href="./">');
const shimTag = '    <script type="module" src="./pureluker-shim/entry.js"></script>\n';
if (!html.includes('pureluker-shim/entry.js')) {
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

// 6. Assemble standalone MV3 extension in dist/extension/
fs.copyFileSync(path.join(ROOT, 'extension', 'manifest.json'), path.join(distExt, 'manifest.json'));
fs.copyFileSync(path.join(ROOT, 'extension', 'background.js'), path.join(distExt, 'background.js'));
fs.mkdirSync(path.join(distExt, 'icons'), { recursive: true });
for (const sz of [16, 48, 128]) {
  fs.copyFileSync(path.join(iconsDir, `ext-${sz}.png`), path.join(distExt, 'icons', `ext-${sz}.png`));
}
fs.cpSync(distWeb, path.join(distExt, 'web'), { recursive: true });

console.log('[build] PureLuker built successfully:');
console.log(`  - Static Web (Pages): ${distWeb}`);
console.log(`  - MV3 Extension:      ${distExt}`);
