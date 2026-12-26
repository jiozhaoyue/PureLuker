import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'shim', 'route-manifest.json');
const OUT_PATH = path.join(ROOT, 'docs-site', 'index.html');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadCapabilities() {
  return {
    PURELUKER_CAPABILITIES: [
      { labelZh: '原版后端直跑（设置/账户/角色/聊天/世界书/预设/扩展扫描）', routePrefixes: ['/api/settings/*', '/api/users/*', '/api/characters/*', '/api/chats/*', '/api/worldinfo/*', '/api/extensions/discover'], status: 'available', detailZh: '直接执行上游 Node.js Express 后端源码，读写 IndexedDB VFS，零手写业务路由。' },
      { labelZh: '模型生成与流式传输（直连 CORS / 代理桥 / ASB）', routePrefixes: ['/api/backends/chat-completions/*', '/api/backends/text-completions/*', '/proxy/*'], status: 'bridge_or_backend', detailZh: '上游 node-fetch 自动接管至浏览器直连或远端代理桥，完整保留 SSE 流式响应与 ASB 兼容。' },
      { labelZh: '图片处理（头像/角色卡/缩略图）', routePrefixes: ['/thumbnail', '/api/avatars/*', '/api/characters/import'], status: 'available', detailZh: '浏览器原生 createImageBitmap + OffscreenCanvas 适配替代原版 Jimp。' },
      { labelZh: '宿主机独占能力（Git 扩展安装 / 本地子进程 / 局域网监听）', routePrefixes: ['/api/extensions/install', '/api/plugins/*'], status: 'backend_required', detailZh: '物理受限于浏览器沙箱，模块边界显式熔断并引导连接原生后端。' },
    ],
  };
}

const BADGE = {
  available: '<span class="badge b-ok">可用</span>',
  bridge_or_backend: '<span class="badge b-warn">需 API / 代理 / 后端</span>',
  degraded: '<span class="badge b-warn">近似降级</span>',
  backend_required: '<span class="badge b-bad">需后端 (501)</span>',
};

export async function generateDocsSite() {
  const { PURELUKER_CAPABILITIES } = await loadCapabilities();
  const manifest = fs.existsSync(MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
    : { totalRoutes: 0, implementedCount: 0, readonlyEmptyCount: 0, backendRequiredCount: 0, degradedCount: 0, routes: {} };

  const capRows = PURELUKER_CAPABILITIES.map(
    (c) => `
          <tr>
            <td><strong>${esc(c.labelZh)}</strong><br/><span class="muted">${esc(c.routePrefixes.slice(0, 4).join(', '))}${c.routePrefixes.length > 4 ? ' …' : ''}</span></td>
            <td>${BADGE[c.status] ?? BADGE.degraded}</td>
            <td>${esc(c.detailZh)}</td>
            <td>${esc(c.workaroundZh || '无需额外配置，纯浏览器开箱即用。')}</td>
          </tr>`,
  ).join('\n');

  const backendOnlyRoutes = Object.entries(manifest.routes || {})
    .filter(([, st]) => st === 'backend_required' || st === 'degraded')
    .sort(([a], [b]) => a.localeCompare(b));

  const routeGroups = new Map();
  for (const [r, st] of backendOnlyRoutes) {
    const group = r.split('/').slice(0, 3).join('/');
    if (!routeGroups.has(group)) routeGroups.set(group, []);
    routeGroups.get(group).push({ route: r, status: st });
  }

  const groupCards = Array.from(routeGroups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([group, items]) => {
      const sample = items.slice(0, 8).map((i) => `<code>${esc(i.route)}</code>`).join(' ');
      const extra = items.length > 8 ? ` <span class="muted">… (+${items.length - 8})</span>` : '';
      return `<div class="route-group"><div class="route-group-head"><strong>${esc(group)}</strong><span class="muted">${items.length} 条</span></div><div class="route-list">${sample}${extra}</div></div>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="zh-CN" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PureLuker 文档</title>
  <link rel="icon" type="image/svg+xml" href="../favicon-dark.svg" />
  <style>
    :root {
      --bg: #1A1A1E;
      --bg-soft: #222226;
      --bg-mute: #2A2A2E;
      --border: #323238;
      --text: #E9E9ED;
      --text-2: #B3B3BE;
      --muted: #868692;
      --brand: #2DD4BF;
      --brand-soft: rgba(45, 212, 191, 0.10);
      --accent: #FBBF24;
      --accent-soft: rgba(251, 191, 36, 0.08);
      --ok: #4ADE80;
      --bad: #F87171;
      --font-serif: "Crimson Pro", "Noto Serif SC", Georgia, serif;
      --font-sans: "DM Sans", -apple-system, BlinkMacSystemFont, "Noto Sans SC", "PingFang SC", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.7;
      background-image:
        radial-gradient(ellipse at 18% 12%, var(--brand-soft) 0%, transparent 45%),
        radial-gradient(ellipse at 85% 8%, var(--accent-soft) 0%, transparent 38%);
    }
    header {
      position: sticky; top: 0; z-index: 20;
      background: rgba(26, 26, 30, 0.88);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .nav {
      max-width: 1180px; margin: 0 auto; padding: 12px 24px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand { display: flex; align-items: center; gap: 10px; color: var(--text); text-decoration: none; font-weight: 700; font-size: 16px; }
    .brand img { width: 24px; height: 24px; }
    .nav-links { display: flex; gap: 18px; flex-wrap: wrap; font-size: 14px; }
    .nav-links a { color: var(--text-2); text-decoration: none; }
    .nav-links a:hover { color: var(--brand); }
    .layout {
      max-width: 1180px; margin: 0 auto; padding: 28px 24px 72px;
      display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 32px;
    }
    aside { position: sticky; top: 72px; align-self: start; border-right: 1px solid var(--border); padding-right: 16px; font-size: 13px; }
    aside h3 { margin: 18px 0 8px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
    aside a { display: block; padding: 4px 0; color: var(--text-2); text-decoration: none; }
    aside a:hover { color: var(--brand); }
    .hero { padding: 8px 0 28px; border-bottom: 1px solid var(--border); }
    .hero-name {
      margin: 0; font-family: var(--font-serif); font-size: 48px; font-weight: 700; letter-spacing: -0.03em;
      background: linear-gradient(145deg, #2DD4BF 0%, #5EEAD4 42%, #FBBF24 100%);
      -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
    }
    .hero-tagline { margin: 8px 0 18px; font-size: 18px; color: var(--text-2); max-width: 680px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--brand); border-radius: 4px; padding: 12px 14px; }
    .stat.warn { border-left-color: var(--accent); }
    .stat.bad { border-left-color: var(--bad); }
    .stat .num { font-family: var(--font-mono); font-size: 24px; font-weight: 700; color: var(--text); }
    .stat .lbl { font-size: 12px; color: var(--muted); }
    section { margin-top: 38px; scroll-margin-top: 72px; }
    h2 { margin: 0 0 12px; font-family: var(--font-serif); font-size: 26px; font-weight: 700; color: var(--text); border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    p, li { color: var(--text-2); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }
    .card { background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--brand); border-radius: 4px; padding: 16px 18px; }
    .card:hover { border-left-color: var(--accent); }
    .card h4 { margin: 0 0 6px; font-size: 15px; color: var(--text); }
    .callout {
      background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--accent);
      border-radius: 4px; padding: 14px 16px; margin: 14px 0; font-size: 14px; color: var(--text-2);
    }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; background: var(--bg-soft); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; font-size: 13.5px; }
    th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
    th { background: var(--bg-mute); color: var(--text); font-weight: 600; }
    tr:last-child td { border-bottom: none; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .b-ok { background: rgba(74, 222, 128, 0.14); color: var(--ok); }
    .b-warn { background: rgba(251, 191, 36, 0.14); color: var(--accent); }
    .b-bad { background: rgba(248, 113, 113, 0.14); color: var(--bad); }
    .muted { color: var(--muted); font-size: 12px; }
    code, pre { font-family: var(--font-mono); background: #121216; border: 1px solid var(--border); border-radius: 4px; }
    code { padding: 1px 5px; font-size: 12.5px; color: #C7E8E4; }
    pre { padding: 12px 14px; overflow-x: auto; font-size: 12.5px; color: #E2E8F0; line-height: 1.6; }
    .route-group { background: var(--bg-soft); border: 1px solid var(--border); border-radius: 4px; padding: 12px 14px; margin-bottom: 10px; }
    .route-group-head { display: flex; justify-content: space-between; margin-bottom: 6px; }
    .route-list { display: flex; flex-wrap: wrap; gap: 6px; }
    a { color: var(--brand); }
    footer { border-top: 1px solid var(--border); padding: 22px; text-align: center; color: var(--muted); font-size: 13px; }
    @media (max-width: 820px) {
      .layout { grid-template-columns: 1fr; }
      aside { position: static; border-right: none; border-bottom: 1px solid var(--border); padding-bottom: 12px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="nav">
      <a class="brand" href="../">
        <img src="../favicon-dark.svg" alt="PureLuker" />
        <span>PureLuker Docs · 0.0.1</span>
      </a>
      <nav class="nav-links">
        <a href="#modes">三种模式</a>
        <a href="#openai-interop">标准 HTTP 接入</a>
        <a href="#mobile-keepalive">移动端与保活边界</a>
        <a href="#unavailable-features">能力与未还原清单</a>
        <a href="#deployment">部署与 CI</a>
        <a href="../">返回应用</a>
      </nav>
    </div>
  </header>

  <div class="layout">
    <aside>
      <h3>架构</h3>
      <a href="#overview">纯胶水定位</a>
      <a href="#modes">三种运行模式</a>
      <a href="#openai-interop">标准 OpenAI 接入</a>
      <a href="#fetch-interceptor">外部拦截器时序</a>
      <a href="#mobile-keepalive">移动端与保活边界</a>
      <h3>兼容性</h3>
      <a href="#unavailable-features">能力矩阵</a>
      <a href="#backend-routes">未还原 / 需后端路由</a>
      <h3>交付</h3>
      <a href="#deployment">部署与 Release</a>
    </aside>

    <main>
      <div class="hero" id="overview">
        <h1 class="hero-name">PureLuker</h1>
        <p class="hero-tagline">基于 <code>funnycups/Luker</code> 上游前端构建的纯胶水、零后端静态 Web/PWA 与 Tauri 2 轻壳。完全保留 Luker 原生标准接口，不发明私有桥接协议；代码仓不存上游源码、不存 <code>dist/</code>，全部产物由 CI 编译发布。</p>
        <div class="callout">
          <strong>重要提醒（浏览器扩展）</strong>：如需配合 <strong>第三方浏览器扩展</strong> 或其他 Chrome/Edge 扩展使用，<strong>必须通过纯前端 + 真实浏览器运行</strong>（本地静态服 / Docker 静态版 / GitHub Pages / Cloudflare Pages 等）。<strong>桌面版（Tauri / Electron）与 Android APK 的 WebView 无法加载浏览器扩展，如需隔离上下文请启用可选通用多 WebView 原语。</strong>
        </div>
        <div class="stats">
          <div class="stat"><div class="num">${manifest.totalRoutes}</div><div class="lbl">上游扫描路由总数</div></div>
          <div class="stat"><div class="num">${manifest.implementedCount}</div><div class="lbl">已真实前端化路由</div></div>
          <div class="stat warn"><div class="num">${manifest.readonlyEmptyCount}</div><div class="lbl">只读安全空探测</div></div>
          <div class="stat bad"><div class="num">${manifest.backendRequiredCount}</div><div class="lbl">明确需后端 (501)</div></div>
          <div class="stat warn"><div class="num">${manifest.degradedCount}</div><div class="lbl">待前端化 / 降级</div></div>
        </div>
      </div>

      <section id="modes">
        <h2>三种标准运行模式</h2>
        <div class="grid">
          <div class="card">
            <h4>1. 纯前端直连（默认）</h4>
            <p>全部数据保存在浏览器 <code>IndexedDB</code>，使用 Luker 原生 Custom OpenAI-compatible 表单直连任意支持 CORS 的标准 API（含官方 Gemini 接口）。</p>
          </div>
          <div class="card">
            <h4>2. 远程代理（PT/PL v1）</h4>
            <p>兼容 <code>pure-tavern-generation-proxy</code> 与 <code>pure-luker-generation-proxy</code> v1 协议（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>），用于绕过 CORS 并透传 SSE。</p>
          </div>
          <div class="card">
            <h4>3. 原生后端直连（ST / Luker）</h4>
            <p>填入运行中的 SillyTavern / Luker / 兼容后端 URL 与可选 Bearer Token，将 <code>/api/*</code> 直接转发至目标后端（需目标允许 CORS）。</p>
          </div>
        </div>
      </section>

      <section id="openai-interop">
        <h2>标准 OpenAI 兼容 / 官方 Gemini API 接入</h2>
        <p>任何遵循标准 <code>/v1/chat/completions</code> 与 <code>/v1/models</code> 的服务（官方 API、本地代理、网关）均可直接接入，无需为 PureLuker 做任何专属适配：</p>
        <pre>Base URL: https://generativelanguage.googleapis.com/v1beta/openai
API Key : Google AI Studio / Google Cloud 申请的官方 Gemini API Key
Model   : gemini-2.5-pro / gemini-2.5-flash</pre>
      </section>

      <section id="fetch-interceptor">
        <h2>可选：外部浏览器扩展 / 脚本如何零改动对接</h2>
        <p>浏览器沙箱禁止网页监听本地 HTTP 端口（<code>127.0.0.1</code>）。若需要在纯浏览器内对接自定义传输层，<strong>不需要修改 PureLuker，也无需任何私有全局变量</strong>——只需像接标准 <code>2api</code> 一样走 HTTP <code>fetch</code> 契约：</p>
        <ol>
          <li>在 PureLuker 原生 API 连接面板选择 <code>Chat Completion → Custom (OpenAI-compatible)</code>，传输模式保持默认的「纯前端直连」。</li>
          <li><strong>Custom Endpoint URL</strong> 填写与外部脚本约定的 HTTPS 占位地址（例如 <code>https://example-bridge.invalid/v1</code>，RFC 2606 保留域，避免 HTTPS 页面混合内容告警）；<strong>API Key</strong> 填任意占位值或脚本校验口令。</li>
          <li>外部脚本通过 <strong><code>document_start</code></strong>（MV3 扩展需 <code>world: "MAIN"</code> + <code>run_at: "document_start"</code>，油猴需 <code>@run-at document-start</code>）抢在 <code>pureluker-shim.js</code> 之前包裹 <code>globalThis.fetch</code>。</li>
          <li>当检测到命中约定地址的 <code>POST /v1/chat/completions</code>（及可选 <code>GET /v1/models</code>）时，在本地拦截并返回标准 <code>Response</code>（JSON 或 <code>text/event-stream</code> SSE 流）；其余请求原样透传。</li>
        </ol>
        <pre>Luker 原生 UI
  └─ POST /api/backends/chat-completions/generate
       └─ PureLuker node-fetch / smartFetch
            └─ nativeFetch("https://example-bridge.invalid/v1/chat/completions", ...)
                 └─ 外部脚本 document_start 拦截并返回标准 Response / SSE</pre>
        <div class="callout">
          <strong>边界说明</strong>：<code>PureLuker</code> 主仓不含任何浏览器扩展、油猴脚本、站点专属 RPC 实现或保活代码，与一切外部伴生项目完全独立。同一套标准 OpenAI <code>fetch</code> 拦截逻辑可同时复用至任意纯前端 OpenAI 兼容客户端。
        </div>
      </section>

      <section id="mobile-keepalive">
        <h2>桌面 / 移动端与后台保活物理边界</h2>
        <table>
          <thead>
            <tr>
              <th>平台</th>
              <th>PureLuker PWA</th>
              <th>扩展 / 脚本能力</th>
              <th>后台保活现实边界</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>桌面端 Edge / Chrome</strong></td>
              <td>支持安装为独立应用窗口</td>
              <td>完整支持 MV3 扩展与用户脚本</td>
              <td>将相关域名加入浏览器「从不置于睡眠状态」排除列表后可长期后台驻留，无需频繁切标签页。</td>
            </tr>
            <tr>
              <td><strong>Android Edge Canary / Firefox</strong></td>
              <td>支持添加到主屏幕</td>
              <td>部分支持扩展或脚本</td>
              <td>关闭系统电池优化 + 锁定后台可降低回收概率，但锁屏/长时间切 App 后 Chromium 仍可能冻结后台 JS，无法保证 100% 不断流。</td>
            </tr>
            <tr>
              <td><strong>Android 原生 Chrome / iOS</strong></td>
              <td>支持 PWA</td>
              <td>不支持标准扩展（iOS 强制 WebKit）</td>
              <td>切后台数秒至数十秒即挂起网页 JS。真正可靠不断流需依赖<strong>后端异步驱动生成</strong>（如原生 Luker 后端）或<strong>原生 App 前台服务</strong>。</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="unavailable-features">
        <h2>能力矩阵与明确不可用清单</h2>
        <p>本表由 <code>scripts/generate-docs.mjs</code> 直接读取 <code>src/runtime/targets/luker.ts</code> 与 <code>shim/route-manifest.json</code> 自动生成。写操作遇后端依赖路由一律返回 HTTP <code>501</code> 与 <code>code: "PURELUKER_BACKEND_REQUIRED"</code>，绝不静默伪造成功。</p>
        <table>
          <thead>
            <tr>
              <th>功能域 / 代表前缀</th>
              <th>纯前端状态</th>
              <th>当前实现 / 原因</th>
              <th>替代方案</th>
            </tr>
          </thead>
          <tbody>${capRows}
          </tbody>
        </table>
      </section>

      <section id="backend-routes">
        <h2>未还原 / 需后端的上游 Luker 路由分组（自动扫描）</h2>
        <p>当前共 <strong>${backendOnlyRoutes.length}</strong> 条上游路由尚未在纯前端还原（含 <strong>${manifest.backendRequiredCount}</strong> 条明确 <code>501</code> 需后端与 <strong>${manifest.degradedCount}</strong> 条待评估/降级）。切换「原生后端直连」即可完整使用全部上游能力：</p>
        ${groupCards}
      </section>

      <section id="verification">
        <h2>二进制校验、Hash 清单与数据备份</h2>
        <ul>
          <li><strong>SHA-256 校验</strong>：每次 Release 附带 <code>SHA256SUMS.txt</code>，Linux 运行 <code>sha256sum -c SHA256SUMS.txt --ignore-missing</code>，macOS 运行 <code>shasum -a 256 -c SHA256SUMS.txt --ignore-missing</code>，Windows PowerShell 运行 <code>Get-FileHash .\PureLuker-*.exe -Algorithm SHA256</code> 核对。</li>
          <li><strong>SLSA 构建来源证明</strong>：CI 通过 <code>actions/attest-build-provenance@v2</code> 为全部 Release 产物签发无密钥溯源证明，执行 <code>gh attestation verify &lt;产物&gt; --repo jiozhaoyue/PureLuker</code> 即可验证确由官方 GitHub Actions 从源码构建。</li>
          <li><strong>Docker Digest 钉死</strong>：生产环境建议使用 <code>ghcr.io/jiozhaoyue/pureluker@sha256:&lt;digest&gt;</code>，或依据 <code>upstream.lock.json</code> 本地源码复现构建。</li>
          <li><strong>IndexedDB 备份与迁移</strong>：纯前端数据全部保存在浏览器 <code>IndexedDB</code>（含 PNG <code>tEXt</code> 角色卡 <code>chara</code>/<code>ccv3</code>），清理站点数据会清空记录；请定期在内置 <code>host-sync</code> 面板导出 JSON 快照。</li>
        </ul>
      </section>

      <section id="deployment">
        <h2>三轨版本、一键启动与 CI 发布矩阵</h2>
        <ul>
          <li><strong>正式版（Stable）</strong>：推送 <code>vX.Y.Z</code> Tag，CI 产出 Web zip + Docker 多架构（<code>:X.Y.Z</code> / <code>:latest</code>）+ Tauri 2 全桌面（Win/Mac/Linux）+ Android APK。</li>
          <li><strong>预览版（Prerelease）</strong>：推送 <code>vX.Y.Z-{alpha,beta,rc}.N</code> Tag，标记 GitHub Prerelease 与对应 Docker 渠道标签（不覆盖 <code>:latest</code>）。</li>
          <li><strong>开发版（Dev / 源码直启，不发 Release）</strong>：推送 <code>main</code> 仅跑 CI 验证、更新 GitHub Pages 与 Docker <code>:dev</code>，不创建 Release、不提交 <code>dist/</code>。</li>
          <li><strong>Clone 一键启动（对标上游 Luker）</strong>：Linux/macOS 运行 <code>./start.sh</code>（更新并启动：<code>./UpdateAndStart.sh</code>）；Windows 运行 <code>Start.bat</code> / <code>UpdateAndStart.bat</code>；支持 <code>PURELUKER_UPSTREAM_REF=release</code> 追踪最新上游。</li>
          <li><strong>Docker 两种模式</strong>：预构建镜像 <code>docker compose up -d</code>（<code>PURELUKER_TAG=latest|rc|beta|dev</code>）；源码实时构建 <code>docker compose -f docker-compose.dev.yml up --build -d</code>。</li>
          <li><strong>静态平台</strong>：Cloudflare Pages / Vercel / Netlify 构建命令 <code>npm ci &amp;&amp; npm run fetch-upstream &amp;&amp; npm run build</code>，输出目录 <code>dist/web</code>。</li>
          <li><strong>扩展使用边界</strong>：桌面版与移动端为轻壳 WebView，无法安装浏览器扩展；如需配合 Chrome/Edge 扩展请使用真实浏览器打开纯前端部署版。</li>
        </ul>
      </section>
    </main>
  </div>

  <footer>
    PureLuker (<code>AGPL-3.0-only</code>) · 源码仓库 <a href="https://github.com/jiozhaoyue/PureLuker" target="_blank" rel="noopener">jiozhaoyue/PureLuker</a> · 上游 <a href="https://github.com/funnycups/Luker" target="_blank" rel="noopener">funnycups/Luker</a> · <a href="../LICENSE" target="_blank" rel="noopener">LICENSE</a> · <a href="../THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">THIRD_PARTY_NOTICES</a> · 图标保留黑白矢量剪影原色
  </footer>
</body>
</html>
`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const cnPath = path.join(path.dirname(OUT_PATH), 'index_cn.html');
  const langBarCn = '<div style="text-align:right;font-size:12px;padding:6px 24px;border-bottom:1px solid #323238;background:#16161a;"><a href="./index.html" style="color:#2DD4BF;text-decoration:none;">English</a> | <strong style="color:#E9E9ED;">简体中文</strong></div>';
  const htmlCn = html.replace('<body>', '<body>' + langBarCn);
  fs.writeFileSync(cnPath, htmlCn, 'utf8');
  const langBarEn = '<div style="text-align:right;font-size:12px;padding:6px 24px;border-bottom:1px solid #323238;background:#16161a;"><strong style="color:#E9E9ED;">English</strong> | <a href="./index_cn.html" style="color:#2DD4BF;text-decoration:none;">简体中文</a></div>';
  const htmlEn = html.replace('<html lang="zh-CN"', '<html lang="en"').replace('<body>', '<body>' + langBarEn);
  fs.writeFileSync(OUT_PATH, htmlEn, 'utf8');
  console.log(`[generate-docs] Generated Luker-style dark docs site: ${OUT_PATH} (${manifest.implementedCount}/${manifest.totalRoutes} actual routes implemented).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await generateDocsSite();
}
