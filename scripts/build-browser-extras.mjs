import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { zipSync, unzipSync } from 'fflate';
import { loadTarget, ROOT } from './targets.mjs';
import { buildHostSettingsPage } from './build/host-settings-ui.mjs';

const target = loadTarget('luker');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, target.lockFile || 'upstream.lock.json'), 'utf8'));
const ver = pkg.version;
const numericVer = String(ver).split('-')[0];
const releaseChannel = (process.env.PURELUKER_RELEASE_CHANNEL || (String(ver).includes('-') ? 'pre' : 'stable')).toLowerCase() === 'pre' ? 'pre' : 'stable';
const stableUserscriptUrl = releaseChannel === 'pre'
  ? 'https://github.com/jiozhaoyue/PureLuker/releases/download/pre/PureLuker.user.js'
  : 'https://github.com/jiozhaoyue/PureLuker/releases/latest/download/PureLuker.user.js';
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
      __PURELUKER_BRAND_LINKS__: JSON.stringify(target.brandLinks || {}),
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
    `// @description  Same-origin pure/host mode switcher managed by PureLuker unified settings UI (no manual JS editing, AGPL-3.0-only).`,
    '// @author       PureLuker Contributors',
    '// @license      AGPL-3.0-only',
    '// @homepageURL  https://github.com/jiozhaoyue/PureLuker',
    '// @supportURL   https://github.com/jiozhaoyue/PureLuker/issues',
    `// @downloadURL  ${stableUserscriptUrl}`,
    `// @updateURL    ${stableUserscriptUrl}`,
    '// @match        http://*/*',
    '// @match        https://*/*',
    '// @run-at       document-start',
    '// @grant        GM_getValue',
    '// @grant        GM_setValue',
    '// @grant        GM_registerMenuCommand',
    '// ==/UserScript==',
    '',
  ].join('\n');
}

function buildUserscriptSource(readableShim) {
  return `${buildUserscriptHeader()}(function () {
  const GM_KEY = 'pureluker.host_settings';
  const DEFAULTS = {
    schemaVersion: 1,
    instanceUrl: 'https://jiozhaoyue.github.io/PureLuker/',
    hostMode: 'pure',
    allowedOrigins: ['http://127.0.0.1:8000', 'http://localhost:8000'],
    proxyUrl: '',
    proxyKey: '',
  };

  function readSettings() {
    try {
      const raw = typeof GM_getValue === 'function' ? GM_getValue(GM_KEY, null) : null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULTS,
          ...parsed,
          allowedOrigins: Array.isArray(parsed.allowedOrigins) ? parsed.allowedOrigins : DEFAULTS.allowedOrigins,
        };
      }
    } catch {}
    return { ...DEFAULTS, allowedOrigins: [...DEFAULTS.allowedOrigins] };
  }

  function saveSettings(next) {
    try {
      if (typeof GM_setValue === 'function') GM_setValue(GM_KEY, JSON.stringify(next));
    } catch {}
  }

  function encodeHash(settings) {
    const bytes = new TextEncoder().encode(JSON.stringify(settings));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return '#pl-settings=' + btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }

  const settings = readSettings();
  const origin = location.origin;
  const allowed = settings.allowedOrigins.includes(origin);
  const isSettingsPage = /\\/pureluker-settings\\.html$/.test(location.pathname);

  if (isSettingsPage) {
    const notifyReady = () => window.dispatchEvent(new Event('pureluker:userscript-ready'));
    window.addEventListener('pureluker:settings-ping', notifyReady);
    window.addEventListener('pureluker:settings-save', (ev) => {
      const detail = ev && ev.detail;
      if (detail && typeof detail === 'object') {
        saveSettings(detail);
        window.dispatchEvent(new Event('pureluker:settings-saved'));
      }
    });
    notifyReady();
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand(allowed ? 'PureLuker: 停用当前站点' : 'PureLuker: 启用当前站点', () => {
      const cur = readSettings();
      const set = new Set(cur.allowedOrigins);
      if (set.has(origin)) set.delete(origin);
      else set.add(origin);
      cur.allowedOrigins = Array.from(set);
      saveSettings(cur);
      location.reload();
    });
    GM_registerMenuCommand('PureLuker: 打开统一设置中心', () => {
      const cur = readSettings();
      const url = new URL('pureluker-settings.html', cur.instanceUrl).toString() + encodeHash(cur);
      window.open(url, '_blank', 'noopener');
    });
  }

  if (!allowed) return;
  try {
    if (!localStorage.getItem('pureluker.host_mode') && settings.hostMode) {
      localStorage.setItem('pureluker.host_mode', settings.hostMode);
    }
    if (settings.proxyUrl && !localStorage.getItem('pureluker_cors_proxy_url')) {
      localStorage.setItem('pureluker_cors_proxy_url', settings.proxyUrl);
    }
    if (settings.proxyKey && !localStorage.getItem('pureluker_cors_proxy_key')) {
      localStorage.setItem('pureluker_cors_proxy_key', settings.proxyKey);
    }
  } catch {}
  function __plRunShimInPageMain() {
${readableShim}
  }
  const mount = document.head || document.documentElement;
  if (mount && typeof document.createElement === 'function') {
    const script = document.createElement('script');
    script.textContent = '(' + __plRunShimInPageMain.toString() + ')();';
    mount.appendChild(script);
    script.remove();
  } else {
    __plRunShimInPageMain();
  }
})();
`;
}

async function buildExtensionFiles({ browser, readableShim, licenseBuf, noticeBuf }) {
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

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-settings-ext-'));
  try {
    await buildHostSettingsPage({
      rootDir: ROOT,
      outDir: tmpDir,
      htmlFileName: 'popup.html',
      jsFileName: 'pureluker-settings.js',
      brandName,
      version: ver,
      iconSrc: './icons/icon-48.png',
    });
    const enc = (str) => new TextEncoder().encode(str);
    return {
      'manifest.json': enc(`${JSON.stringify(manifest, null, 2)}\n`),
      'popup.html': fs.readFileSync(path.join(tmpDir, 'popup.html')),
      'pureluker-settings.js': fs.readFileSync(path.join(tmpDir, 'pureluker-settings.js')),
      'content/pure-shim.js': enc(readableShim),
      'icons/icon-16.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'icon-16.png')),
      'icons/icon-32.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'icon-32.png')),
      'icons/icon-48.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'icon-48.png')),
      'icons/icon-128.png': fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'icon-128.png')),
      LICENSE: licenseBuf,
      'THIRD_PARTY_NOTICES.txt': noticeBuf,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function verifyZipArchive(zipPath, browser) {
  const buf = fs.readFileSync(zipPath);
  if (buf.length > MAX_EXT_ZIP_BYTES) {
    throw new Error(`${path.basename(zipPath)} exceeds budget (${buf.length} > ${MAX_EXT_ZIP_BYTES})`);
  }
  const entries = unzipSync(new Uint8Array(buf));
  for (const required of ['manifest.json', 'popup.html', 'pureluker-settings.js', 'content/pure-shim.js', 'icons/icon-16.png', 'icons/icon-32.png', 'icons/icon-48.png', 'icons/icon-128.png', 'LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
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
const licenseBuf = fs.readFileSync(path.join(ROOT, 'LICENSE'));
if (licenseBuf.length < 30000) {
  throw new Error('Root LICENSE missing or truncated; full unmodified GNU AGPLv3 text is required.');
}
const noticeBuf = Buffer.from(buildNoticeText(), 'utf8');
const readableShim = await bundleReadableShim();

const userscriptContent = buildUserscriptSource(readableShim);
const userscriptBytes = Buffer.byteLength(userscriptContent, 'utf8');
if (userscriptBytes > MAX_USERSCRIPT_BYTES) {
  throw new Error(`Userscript exceeds budget (${userscriptBytes} > ${MAX_USERSCRIPT_BYTES})`);
}
const userscriptOut = path.join(distDir, `PureLuker-${ver}-userscript.user.js`);
fs.writeFileSync(userscriptOut, userscriptContent, 'utf8');
fs.writeFileSync(path.join(distDir, 'PureLuker.user.js'), userscriptContent, 'utf8');
const distWeb = path.join(distDir, 'web');
if (fs.existsSync(distWeb)) {
  fs.writeFileSync(path.join(distWeb, 'pureluker-host.user.js'), userscriptContent, 'utf8');
}

const outputs = [];
for (const browser of ['chromium', 'firefox']) {
  const files = await buildExtensionFiles({ browser, readableShim, licenseBuf, noticeBuf });
  const zipped = zipSync(files, { level: 9 });
  const outPath = path.join(distDir, `PureLuker-${ver}-browser-ext-${browser}.zip`);
  fs.writeFileSync(outPath, zipped);
  verifyZipArchive(outPath, browser);
  outputs.push({ name: path.basename(outPath), bytes: zipped.length });
}

console.log(`[browser-extras] Built & verified userscript: ${path.basename(userscriptOut)} (${(userscriptBytes / 1024).toFixed(1)} KB, unminified, menu + unified settings sync)`);
for (const o of outputs) {
  console.log(`[browser-extras] Built & verified MV3 archive: ${o.name} (${(o.bytes / 1024).toFixed(1)} KB, unified settings UI)`);
}
