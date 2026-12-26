import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { zipSync, unzipSync } from 'fflate';
import { loadTarget, ROOT } from './targets.mjs';

const target = loadTarget('luker');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, target.lockFile || 'upstream.lock.json'), 'utf8'));
const ver = pkg.version;
const numericVer = String(ver).split('-')[0];
const brandName = target.brandName || 'PureLuker';
const upstreamBrand = target.upstreamBrand || 'Luker';
const dbName = target.dbName || 'pureluker';
const distDir = path.join(ROOT, 'dist');
const extSrcDir = path.join(ROOT, 'apps', 'browser-extension');

const MAX_USERSCRIPT_BYTES = 512 * 1024;
const MAX_EXT_ZIP_BYTES = 1024 * 1024;

function buildNoticeText() {
  const base = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.txt'), 'utf8').trimEnd();
  return [
    base,
    '',
    'Build-Specific Source Lock',
    '--------------------------',
    `- Product:            ${brandName} Browser Extras ${ver}`,
    `- Upstream repo:      https://github.com/${lock.repository || target.repository}`,
    `- Upstream tag:       ${lock.tag || '(branch tip)'}`,
    `- Upstream commit:    ${lock.commit || '(unknown)'}`,
    '- PureLuker source:   https://github.com/jiozhaoyue/PureLuker',
    '- License text file:  ./LICENSE (GNU Affero General Public License v3.0 only)',
    '',
  ].join('\n');
}

async function bundleReadableShim() {
  const res = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'shim', 'entry.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: false,
    write: false,
    legalComments: 'inline',
    define: {
      __PURELUKER_TARGET_ID__: JSON.stringify(target.id),
      __PURELUKER_TARGET_BRAND__: JSON.stringify(brandName),
      __PURELUKER_UPSTREAM_BRAND__: JSON.stringify(upstreamBrand),
      __PURELUKER_TARGET_DB_NAME__: JSON.stringify(dbName),
      __PURELUKER_VERSION__: JSON.stringify(ver),
    },
  });
  return res.outputFiles[0].text;
}

function buildUserscriptHeader() {
  return [
    '// ==UserScript==',
    `// @name         ${brandName} Host Mode Switcher`,
    '// @namespace    https://github.com/jiozhaoyue/PureLuker',
    `// @version      ${numericVer}`,
    `// @description  Inject PureLuker parasitic pure/host mode shim on same-origin Luker/SillyTavern instances (AGPL-3.0-only).`,
    '// @author       PureLuker Contributors',
    '// @license      AGPL-3.0-only',
    '// @homepageURL  https://github.com/jiozhaoyue/PureLuker',
    '// @supportURL   https://github.com/jiozhaoyue/PureLuker/issues',
    '// @downloadURL  https://jiozhaoyue.github.io/PureLuker/pureluker-host.user.js',
    '// @updateURL    https://jiozhaoyue.github.io/PureLuker/pureluker-host.user.js',
    '// @match        http://127.0.0.1:8000/*',
    '// @match        http://localhost:8000/*',
    '// @run-at       document-start',
    '// @grant        none',
    '// ==/UserScript==',
    '',
  ].join('\n');
}

function buildExtensionFiles({ browser, readableShim, licenseBuf, noticeBuf }) {
  const baseManifest = JSON.parse(fs.readFileSync(path.join(extSrcDir, 'manifest.base.json'), 'utf8'));
  const manifest = {
    ...baseManifest,
    version: numericVer,
    ...(browser === 'chromium' ? { version_name: ver } : {}),
  };
  if (browser === 'firefox') {
    manifest.browser_specific_settings = {
      gecko: {
        id: 'pureluker@jiozhaoyue.github.io',
        strict_min_version: '115.0',
      },
    };
  }
  const enc = (str) => new TextEncoder().encode(str);
  return {
    'manifest.json': enc(`${JSON.stringify(manifest, null, 2)}\n`),
    'popup.html': fs.readFileSync(path.join(extSrcDir, 'popup.html')),
    'popup.css': fs.readFileSync(path.join(extSrcDir, 'popup.css')),
    'popup.js': fs.readFileSync(path.join(extSrcDir, 'popup.js')),
    'content/pure-shim.js': enc(readableShim),
    'icons/icon-48.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'apple-icon-57x57.png')),
    'icons/icon-128.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'apple-icon-144x144.png')),
    LICENSE: licenseBuf,
    'THIRD_PARTY_NOTICES.txt': noticeBuf,
  };
}

function verifyZipArchive(zipPath, browser) {
  const buf = fs.readFileSync(zipPath);
  if (buf.length > MAX_EXT_ZIP_BYTES) {
    throw new Error(`${path.basename(zipPath)} exceeds budget (${buf.length} > ${MAX_EXT_ZIP_BYTES})`);
  }
  const entries = unzipSync(new Uint8Array(buf));
  for (const required of ['manifest.json', 'popup.html', 'popup.css', 'popup.js', 'content/pure-shim.js', 'icons/icon-48.png', 'icons/icon-128.png', 'LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
    if (!entries[required]) throw new Error(`${path.basename(zipPath)} missing entry: ${required}`);
  }
  if (entries.LICENSE.length < 30000) {
    throw new Error(`${path.basename(zipPath)} LICENSE truncated (${entries.LICENSE.length} bytes)`);
  }
  const mf = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
  if (mf.manifest_version !== 3) throw new Error(`${path.basename(zipPath)} expected manifest_version 3`);
  if (browser === 'firefox' && !mf.browser_specific_settings?.gecko?.id) {
    throw new Error(`${path.basename(zipPath)} missing gecko id`);
  }
}

fs.mkdirSync(distDir, { recursive: true });
const licensePath = path.join(ROOT, 'LICENSE');
const licenseBuf = fs.readFileSync(licensePath);
if (licenseBuf.length < 30000) {
  throw new Error('Root LICENSE missing or truncated; full unmodified GNU AGPLv3 text is required.');
}
const noticeBuf = Buffer.from(buildNoticeText(), 'utf8');
const readableShim = await bundleReadableShim();

// 1. Readable userscript (Tampermonkey / Violentmonkey / GreasyFork compatible)
const userscriptContent = `${buildUserscriptHeader()}${readableShim}`;
const userscriptBytes = Buffer.byteLength(userscriptContent, 'utf8');
if (userscriptBytes > MAX_USERSCRIPT_BYTES) {
  throw new Error(`Userscript exceeds budget (${userscriptBytes} > ${MAX_USERSCRIPT_BYTES})`);
}
const userscriptOut = path.join(distDir, `PureLuker-${ver}-userscript.user.js`);
fs.writeFileSync(userscriptOut, userscriptContent, 'utf8');
const distWeb = path.join(distDir, 'web');
if (fs.existsSync(distWeb)) {
  fs.writeFileSync(path.join(distWeb, 'pureluker-host.user.js'), userscriptContent, 'utf8');
}

// 2. MV3 browser extension archives (Chromium + Firefox) built via fflate (zero hand-rolled ZIP)
const outputs = [];
for (const browser of ['chromium', 'firefox']) {
  const files = buildExtensionFiles({ browser, readableShim, licenseBuf, noticeBuf });
  const zipped = zipSync(files, { level: 9 });
  const outPath = path.join(distDir, `PureLuker-${ver}-browser-ext-${browser}.zip`);
  fs.writeFileSync(outPath, zipped);
  verifyZipArchive(outPath, browser);
  outputs.push({ name: path.basename(outPath), bytes: zipped.length });
}

console.log(`[browser-extras] Built & verified userscript: ${path.basename(userscriptOut)} (${(userscriptBytes / 1024).toFixed(1)} KB, unminified)`);
for (const o of outputs) {
  console.log(`[browser-extras] Built & verified MV3 archive: ${o.name} (${(o.bytes / 1024).toFixed(1)} KB)`);
}
