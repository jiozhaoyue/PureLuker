#!/usr/bin/env node
/**
 * PureLuker Full MV3 Offline Dual-Engine Browser Extension Builder
 * Packages dist/unified/ into self-contained Chromium & Firefox MV3 ZIPs
 * (stable chrome-extension:// origin, zero <all_urls> / zero CORS overlap with TCB).
 * Note: Legacy .user.js userscript distribution is retired per unified dual-engine RFC.
 */
import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
import { ROOT } from './targets.mjs';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const ver = pkg.version;
const numericVer = String(ver).split('-')[0];
const unifiedDir = path.join(ROOT, 'dist', 'unified');
const distDir = path.join(ROOT, 'dist');

if (!fs.existsSync(path.join(unifiedDir, 'index.html'))) {
  throw new Error(`Missing ${unifiedDir}/index.html. Run npm run build:unified first.`);
}

function walkUnified(baseDir) {
  const files = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) {
        const rel = path.relative(baseDir, abs).split(path.sep).join('/');
        files[rel] = fs.readFileSync(abs);
      }
    }
  }
  walk(baseDir);
  return files;
}

const baseManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'browser-extension', 'manifest.base.json'), 'utf8'));
const licenseBuf = fs.readFileSync(path.join(ROOT, 'LICENSE'));
const noticeBuf = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.txt'));
const unifiedFiles = walkUnified(unifiedDir);

const launcherHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>PureLuker</title>
<style>body{margin:0;padding:16px;background:#0d1117;color:#e6edf3;font:13px system-ui,sans-serif;min-width:240px;}
button{width:100%;padding:10px 12px;border-radius:8px;border:1px solid #388bfd;background:#1f6feb;color:#fff;font-weight:600;cursor:pointer;}</style>
</head>
<body>
<p style="margin:0 0 10px;">PureLuker Full Offline Dual-Engine Shell (Luker / SillyTavern)</p>
<button id="open_btn">Open PureLuker</button>
<script src="launcher.js"></script>
</body></html>`;
const launcherJs = `document.getElementById('open_btn').addEventListener('click', () => {
  const url = chrome.runtime.getURL('index.html');
  chrome.tabs.create({ url });
  window.close();
});`;

for (const browser of ['chromium', 'firefox']) {
  const manifest = {
    ...baseManifest,
    version: numericVer,
    description: 'PureLuker full offline dual-engine browser shell (Luker <-> SillyTavern, AGPL-3.0-only).',
    action: {
      ...baseManifest.action,
      default_popup: 'launcher.html',
    },
    permissions: ['storage'],
  };
  delete manifest.web_accessible_resources;
  if (browser === 'firefox') {
    manifest.browser_specific_settings = {
      gecko: { id: 'pureluker@jiozhaoyue.github.io', strict_min_version: '121.0' },
    };
  }

  const archive = {
    ...unifiedFiles,
    'manifest.json': Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'),
    'launcher.html': Buffer.from(launcherHtml, 'utf8'),
    'launcher.js': Buffer.from(launcherJs, 'utf8'),
    'LICENSE': licenseBuf,
    'THIRD_PARTY_NOTICES.txt': noticeBuf,
  };
  for (const sz of [16, 32, 48, 128]) {
    const iconP = path.join(ROOT, 'assets', 'icons', `icon-${sz}.png`);
    if (fs.existsSync(iconP)) archive[`icons/icon-${sz}.png`] = fs.readFileSync(iconP);
  }

  const zipped = zipSync(archive, { level: 6 });
  const outZip = path.join(distDir, `PureLuker-${ver}-extension-full-${browser}.zip`);
  fs.writeFileSync(outZip, zipped);
  console.log(`[build:browser-extras] Built ${browser} Full MV3 extension: ${outZip} (${(zipped.length / 1024 / 1024).toFixed(2)} MB)`);
}
