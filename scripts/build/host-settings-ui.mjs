import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

/**
 * Single source of truth for PureLuker's unified host settings UI.
 * Emits `pureluker-settings.html` + `pureluker-settings.js` (no inline script -> MV3 CSP safe)
 * reused identically by Web/PWA, Desktop/Mobile/HarmonyOS WebViews, VS Code Webview, and Browser Extension.
 */
export async function buildHostSettingsPage({
  rootDir,
  outDir,
  htmlFileName = 'pureluker-settings.html',
  jsFileName = 'pureluker-settings.js',
  brandName = 'PureLuker',
  version = '0.1.0',
  iconSrc = './img/apple-icon-57x57.png',
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsOut = path.join(outDir, jsFileName);
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'src', 'settings', 'host-settings-ui.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: false,
    define: {
      __PURELUKER_VERSION__: JSON.stringify(version),
      __PURELUKER_BRAND__: JSON.stringify(brandName),
    },
    outfile: jsOut,
  });

  const html = `<!doctype html>
<html lang="en" data-theme-luminance="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${brandName} · Unified Settings</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #1a1a1e;
      --card: #242429;
      --border: #323238;
      --text: #e9e9ed;
      --muted: #a1a1aa;
      --accent: #2dd4bf;
      --accent-ink: #0f1716;
      --err: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font: 13px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: flex;
      justify-content: center;
      padding: 20px 14px;
    }
    .pl-ext-mode body {
      min-height: auto;
      width: 360px;
      padding: 0;
    }
    .pl-shell {
      width: 100%;
      max-width: 560px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      height: fit-content;
    }
    .pl-ext-mode .pl-shell {
      border: 0;
      border-radius: 0;
      max-width: none;
    }
    .pl-head {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 14px;
      background: #16161a;
      border-bottom: 1px solid var(--border);
    }
    .pl-head h1 { margin: 0; font-size: 15px; font-weight: 600; }
    .pl-sub { font-size: 11px; color: var(--muted); }
    .pl-head-actions {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .pl-badge {
      font-size: 10px;
      color: var(--accent);
      background: rgba(45, 212, 191, 0.12);
      border: 1px solid rgba(45, 212, 191, 0.35);
      border-radius: 999px;
      padding: 2px 8px;
      white-space: nowrap;
    }
    .pl-ext-mode .pl-badge { display: none; }
    .pl-lang-btn {
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #1f1f24;
      color: var(--text);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .pl-lang-btn:hover { border-color: var(--accent); color: var(--accent); }
    .pl-body { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .pl-field { display: flex; flex-direction: column; gap: 4px; }
    label { font-size: 12px; color: var(--muted); }
    input, select, textarea {
      width: 100%;
      padding: 7px 9px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #1a1a1e;
      color: var(--text);
      font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    input:focus, select:focus, textarea:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
    .pl-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .pl-grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
    .pl-btn {
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #1f1f24;
      color: var(--text);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .pl-btn:hover { border-color: var(--accent); }
    .pl-btn-primary {
      background: var(--accent);
      color: var(--accent-ink);
      border-color: var(--accent);
      font-weight: 600;
    }
    .pl-sep { border: 0; border-top: 1px solid var(--border); margin: 2px 0; }
    .pl-status { margin: 0; min-height: 16px; font-size: 11px; color: var(--accent); word-break: break-all; }
    .pl-status.is-error { color: var(--err); }
    .pl-foot {
      display: flex;
      justify-content: center;
      gap: 8px;
      padding: 8px 14px;
      border-top: 1px solid var(--border);
      background: #16161a;
      font-size: 11px;
      color: var(--muted);
    }
    .pl-foot a { color: var(--accent); text-decoration: none; }
    .pl-foot a:hover { text-decoration: underline; }
    details summary { cursor: pointer; font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <section class="pl-shell">
    <header class="pl-head">
      <img src="${iconSrc}" alt="${brandName}" width="26" height="26">
      <div>
        <h1 id="pl-heading">${brandName} Unified Settings</h1>
        <span id="pl-ver" class="pl-sub">AGPL-3.0-only</span>
      </div>
      <div class="pl-head-actions">
        <span id="pl-sync-badge" class="pl-badge" data-i18n="badgeDefault">Shared Settings Center</span>
        <button id="pl-lang-toggle" class="pl-lang-btn" type="button" data-i18n="langToggle">中文</button>
      </div>
    </header>

    <main class="pl-body">
      <div class="pl-field">
        <label for="pl-instance-url" data-i18n="instanceUrlLabel">Instance URL (Pages / Docker / Self-Host)</label>
        <input id="pl-instance-url" type="url" placeholder="https://jiozhaoyue.github.io/PureLuker/">
      </div>

      <div class="pl-grid">
        <button id="pl-open" class="pl-btn pl-btn-primary" type="button" data-i18n="openPl">Open PureLuker</button>
        <button id="pl-open-st" class="pl-btn" type="button" data-i18n="openPt">Open PureTavern</button>
      </div>

      <hr class="pl-sep">

      <div class="pl-field">
        <label for="pl-host-mode" data-i18n="hostModeLabel">Default Host Mode</label>
        <select id="pl-host-mode">
          <option value="pure" data-i18n="modePureOpt">pure (Pure-Frontend IndexedDB Runtime)</option>
          <option value="host" data-i18n="modeHostOpt">host (Pass-Through to Host Backend)</option>
        </select>
      </div>

      <div class="pl-field">
        <label for="pl-allowed-origins" data-i18n="allowedOriginsLabel">Auto-Enable Origins for Userscript / Extension (one origin per line)</label>
        <textarea id="pl-allowed-origins" rows="3" placeholder="http://127.0.0.1:8000&#10;http://localhost:8000"></textarea>
      </div>

      <div class="pl-grid">
        <button id="pl-mode-pure" class="pl-btn" type="button" data-i18n="switchPure">Switch Tab to pure</button>
        <button id="pl-mode-host" class="pl-btn" type="button" data-i18n="switchHost">Switch Tab to host</button>
      </div>

      <details>
        <summary data-i18n="proxySummary">Optional: Stateless CORS Proxy &amp; Cross-Device Sync</summary>
        <div class="pl-body" style="padding:8px 0 0;">
          <div class="pl-field">
            <label for="pl-proxy-url" data-i18n="proxyUrlLabel">CORS Proxy URL (PT/PL v1)</label>
            <input id="pl-proxy-url" type="url" placeholder="https://proxy.example.com">
          </div>
          <div class="pl-field">
            <label for="pl-proxy-key" data-i18n="proxyKeyLabel">CORS Proxy Key</label>
            <input id="pl-proxy-key" type="password" placeholder="Optional" data-i18n-placeholder="proxyKeyPlaceholder">
          </div>
          <div class="pl-grid-3">
            <button id="pl-export" class="pl-btn" type="button" data-i18n="exportJson">Export JSON</button>
            <button id="pl-copy-sync-link" class="pl-btn" type="button" data-i18n="copySyncLink">Copy Sync Link</button>
            <button id="pl-import" class="pl-btn" type="button" data-i18n="importJson">Import JSON</button>
          </div>
          <textarea id="pl-json-box" rows="2" placeholder="Paste unified settings JSON and click Import" data-i18n-placeholder="jsonBoxPlaceholder"></textarea>
        </div>
      </details>

      <div class="pl-grid">
        <button id="pl-save" class="pl-btn pl-btn-primary" type="button" data-i18n="saveAndSync">Save &amp; Sync</button>
        <button id="pl-reset-origins" class="pl-btn" type="button" data-i18n="resetOrigins">Reset Default Origins</button>
      </div>

      <p id="pl-status" class="pl-status" role="status" aria-live="polite"></p>
    </main>

    <footer class="pl-foot">
      <a href="https://github.com/jiozhaoyue/PureLuker" target="_blank" rel="noopener">Source</a>
      <span>·</span>
      <a href="./LICENSE" target="_blank" rel="noopener">AGPL-3.0-only</a>
      <span>·</span>
      <a href="./THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">Notices</a>
    </footer>
  </section>
  <script src="./${jsFileName}"></script>
</body>
</html>
`;
  fs.writeFileSync(path.join(outDir, htmlFileName), html, 'utf8');
}
