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
    },
    outfile: jsOut,
  });

  const html = `<!doctype html>
<html lang="zh-CN" data-theme-luminance="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${brandName} · 统一设置中心</title>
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
    .pl-badge {
      margin-left: auto;
      font-size: 10px;
      color: var(--accent);
      background: rgba(45, 212, 191, 0.12);
      border: 1px solid rgba(45, 212, 191, 0.35);
      border-radius: 999px;
      padding: 2px 8px;
      white-space: nowrap;
    }
    .pl-ext-mode .pl-badge { display: none; }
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
        <h1>${brandName} 统一设置</h1>
        <span id="pl-ver" class="pl-sub">AGPL-3.0-only</span>
      </div>
      <span id="pl-sync-badge" class="pl-badge">同源共享设置中心</span>
    </header>

    <main class="pl-body">
      <div class="pl-field">
        <label for="pl-instance-url">实例地址（Pages / Docker / 自托管）</label>
        <input id="pl-instance-url" type="url" placeholder="https://jiozhaoyue.github.io/PureLuker/">
      </div>

      <div class="pl-grid">
        <button id="pl-open" class="pl-btn pl-btn-primary" type="button">打开 PureLuker</button>
        <button id="pl-open-st" class="pl-btn" type="button">打开 PureTavern</button>
      </div>

      <hr class="pl-sep">

      <div class="pl-field">
        <label for="pl-host-mode">默认寄生模式</label>
        <select id="pl-host-mode">
          <option value="pure">pure（纯前端 IndexedDB 运行时）</option>
          <option value="host">host（零拦截直通宿主后端）</option>
        </select>
      </div>

      <div class="pl-field">
        <label for="pl-allowed-origins">油猴 / 扩展自动启用站点（每行一个 origin，无需手改 JS）</label>
        <textarea id="pl-allowed-origins" rows="3" placeholder="http://127.0.0.1:8000&#10;http://localhost:8000"></textarea>
      </div>

      <div class="pl-grid">
        <button id="pl-mode-pure" class="pl-btn" type="button">当前页切到 pure</button>
        <button id="pl-mode-host" class="pl-btn" type="button">当前页切到 host</button>
      </div>

      <details>
        <summary>可选：无状态 CORS 代理与跨端同步</summary>
        <div class="pl-body" style="padding:8px 0 0;">
          <div class="pl-field">
            <label for="pl-proxy-url">CORS 代理地址（PT/PL v1）</label>
            <input id="pl-proxy-url" type="url" placeholder="https://proxy.example.com">
          </div>
          <div class="pl-field">
            <label for="pl-proxy-key">CORS 代理密钥</label>
            <input id="pl-proxy-key" type="password" placeholder="可选">
          </div>
          <div class="pl-grid-3">
            <button id="pl-export" class="pl-btn" type="button">导出 JSON</button>
            <button id="pl-copy-sync-link" class="pl-btn" type="button">复制同步链接</button>
            <button id="pl-import" class="pl-btn" type="button">导入 JSON</button>
          </div>
          <textarea id="pl-json-box" rows="2" placeholder="粘贴统一配置 JSON 后点导入"></textarea>
        </div>
      </details>

      <div class="pl-grid">
        <button id="pl-save" class="pl-btn pl-btn-primary" type="button">保存并同步</button>
        <button id="pl-reset-origins" class="pl-btn" type="button">恢复默认站点</button>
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
