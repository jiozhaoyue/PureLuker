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
  const tmpFile = path.join(os.tmpdir(), `pureluker-caps-${process.pid}.mjs`);
  try {
    await esbuild.build({
      entryPoints: [path.join(ROOT, 'src', 'shim', 'capabilities.ts')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node18',
      outfile: tmpFile,
    });
    return await import(`${pathToFileURL(tmpFile).href}?t=${Date.now()}`);
  } finally {
    try {
      fs.rmSync(tmpFile, { force: true });
    } catch {}
  }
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
            <td>${esc(c.reasonZh)}</td>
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
    /* Editorial Manuscript Dark Theme aligned with upstream Luker VitePress docs */
    :root {
      --bg: #1A1A1E;
      --bg-soft: #222226;
      --bg-mute: #2A2A2E;
      --border: #323238;
      --text: #E9E9ED;
      --text-2: #B3B3BE;
      --muted: #868692;
      --brand: #2DD4BF;
      --brand-2: #14B8A6;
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
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(26, 26, 30, 0.88);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .nav {
      max-width: 1180px;
      margin: 0 auto;
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      color: var(--text);
      text-decoration: none;
      font-weight: 700;
      font-size: 16px;
    }
    .brand img { width: 24px; height: 24px; }
    .nav-links { display: flex; gap: 18px; flex-wrap: wrap; font-size: 14px; }
    .nav-links a { color: var(--text-2); text-decoration: none; }
    .nav-links a:hover { color: var(--brand); }
    .layout {
      max-width: 1180px;
      margin: 0 auto;
      padding: 28px 24px 72px;
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr);
      gap: 32px;
    }
    aside {
      position: sticky;
      top: 72px;
      align-self: start;
      border-right: 1px solid var(--border);
      padding-right: 16px;
      font-size: 13px;
    }
    aside h3 {
      margin: 18px 0 8px;
      font-size: 12px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted);
    }
    aside a {
      display: block;
      padding: 4px 0;
      color: var(--text-2);
      text-decoration: none;
    }
    aside a:hover { color: var(--brand); }
    .hero { padding: 8px 0 28px; border-bottom: 1px solid var(--border); }
    .hero-name {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 48px;
      font-weight: 700;
      letter-spacing: -0.03em;
      background: linear-gradient(145deg, #2DD4BF 0%, #5EEAD4 42%, #FBBF24 100%);
      -webkit-background-clip: text;
      background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .hero-tagline {
      margin: 8px 0 18px;
      font-size: 18px;
      color: var(--text-2);
      max-width: 680px;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
      margin-top: 18px;
    }
    .stat {
      background: var(--bg-soft);
      border: 1px solid var(--border);
      border-left: 3px solid var(--brand);
      border-radius: 4px;
      padding: 12px 14px;
    }
    .stat.warn { border-left-color: var(--accent); }
    .stat.bad { border-left-color: var(--bad); }
    .stat .num { font-family: var(--font-mono); font-size: 24px; font-weight: 700; color: var(--text); }
    .stat .lbl { font-size: 12px; color: var(--muted); }
    section { margin-top: 38px; scroll-margin-top: 72px; }
    h2 {
      margin: 0 0 12px;
      font-family: var(--font-serif);
      font-size: 26px;
      font-weight: 700;
      color: var(--text);
      border-bottom: 1px solid var(--border);
      padding-bottom: 6px;
    }
    h3 { margin: 18px 0 8px; font-size: 16px; color: var(--brand); }
    p, li { color: var(--text-2); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 14px;
    }
    .card {
      background: var(--bg-soft);
      border: 1px solid var(--border);
      border-left: 3px solid var(--brand);
      border-radius: 4px;
      padding: 16px 18px;
    }
    .card:hover { border-left-color: var(--accent); }
    .card h4 { margin: 0 0 6px; font-size: 15px; color: var(--text); }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 14px 0;
      background: var(--bg-soft);
      border: 1px solid var(--border);
      border-radius: 4px;
      overflow: hidden;
      font-size: 13.5px;
    }
    th, td {
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      text-align: left;
      vertical-align: top;
    }
    th { background: var(--bg-mute); color: var(--text); font-weight: 600; }
    tr:last-child td { border-bottom: none; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    .b-ok { background: rgba(74, 222, 128, 0.14); color: var(--ok); }
    .b-warn { background: rgba(251, 191, 36, 0.14); color: var(--accent); }
    .b-bad { background: rgba(248, 113, 113, 0.14); color: var(--bad); }
    .muted { color: var(--muted); font-size: 12px; }
    code, pre {
      font-family: var(--font-mono);
      background: #121216;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    code { padding: 1px 5px; font-size: 12.5px; color: #C7E8E4; }
    pre { padding: 12px 14px; overflow-x: auto; font-size: 12.5px; color: #E2E8F0; line-height: 1.6; }
    .route-group {
      background: var(--bg-soft);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 12px 14px;
      margin-bottom: 10px;
    }
    .route-group-head { display: flex; justify-content: space-between; margin-bottom: 6px; }
    .route-list { display: flex; flex-wrap: wrap; gap: 6px; }
    a { color: var(--brand); }
    footer {
      border-top: 1px solid var(--border);
      padding: 22px;
      text-align: center;
      color: var(--muted);
      font-size: 13px;
    }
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
        <a href="#modes">四种模式</a>
        <a href="#gemini-official">官方 API</a>
        <a href="#bridge-protocol">通用 Bridge</a>
        <a href="#unavailable-features">能力与不可用清单</a>
        <a href="#deployment">部署与 CI</a>
        <a href="../">返回应用</a>
      </nav>
    </div>
  </header>

  <div class="layout">
    <aside>
      <h3>架构</h3>
      <a href="#overview">纯胶水定位</a>
      <a href="#modes">四种运行模式</a>
      <a href="#gemini-official">官方 Gemini API</a>
      <a href="#bridge-protocol">通用 Bridge 协议</a>
      <h3>兼容性</h3>
      <a href="#unavailable-features">能力矩阵</a>
      <a href="#backend-routes">需后端路由清单</a>
      <h3>交付</h3>
      <a href="#deployment">部署与 Release</a>
    </aside>

    <main>
      <div class="hero" id="overview">
        <h1 class="hero-name">PureLuker</h1>
        <p class="hero-tagline">基于 <code>funnycups/Luker</code> 上游前端构建的纯胶水、零后端静态 Web/PWA 外壳。代码仓不存上游源码、不存 <code>dist/</code>，全部产物由 CI 编译并发布至 GitHub Pages、Release 与 GHCR。</p>
        <div class="stats">
          <div class="stat"><div class="num">${manifest.totalRoutes}</div><div class="lbl">上游扫描路由总数</div></div>
          <div class="stat"><div class="num">${manifest.implementedCount}</div><div class="lbl">已真实前端化路由</div></div>
          <div class="stat warn"><div class="num">${manifest.readonlyEmptyCount}</div><div class="lbl">只读安全空探测</div></div>
          <div class="stat bad"><div class="num">${manifest.backendRequiredCount}</div><div class="lbl">明确需后端 (501)</div></div>
        </div>
      </div>

      <section id="modes">
        <h2>四种运行模式（可自由组合）</h2>
        <div class="grid">
          <div class="card">
            <h4>1. 纯前端直连（默认）</h4>
            <p>全部数据保存在浏览器 <code>IndexedDB</code>，直接调用支持 CORS 的官方 OpenAI / Gemini / OpenRouter 兼容接口，零服务器依赖。</p>
          </div>
          <div class="card">
            <h4>2. 远程代理（PT/PL v1）</h4>
            <p>兼容 <code>pure-tavern-generation-proxy</code> 与 <code>pure-luker-generation-proxy</code> v1 协议（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>），可复用轻量 Go/Node/Python 转发器。</p>
          </div>
          <div class="card">
            <h4>3. 原生后端直连（ST / Luker）</h4>
            <p>填入运行中的 SillyTavern / Luker / 兼容后端 URL 与可选 Bearer Token，将 <code>/api/*</code> 直接转发至目标后端（需目标允许 CORS）。</p>
          </div>
          <div class="card">
            <h4>4. 通用伴生桥接</h4>
            <p>与任何具体站点彻底解耦。任何可选扩展或脚本只要挂载 <code>window.__PURELUKER_BRIDGE__</code>，即可提供免 CORS <code>fetch</code> 或中继能力。</p>
          </div>
        </div>
      </section>

      <section id="gemini-official">
        <h2>官方 Gemini API 直连指南</h2>
        <p>推荐使用 Google 官方 API Key 直接接入，稳定、合规且无需任何第三方桥接：</p>
        <pre>Base URL: https://generativelanguage.googleapis.com/v1beta/openai
API Key : Google AI Studio / Google Cloud 申请的官方 Gemini API Key
Model   : gemini-2.5-pro / gemini-2.5-flash</pre>
      </section>

      <section id="bridge-protocol">
        <h2>通用 Bridge 协议（<code>window.__PURELUKER_BRIDGE__</code>）</h2>
        <p>PureLuker 完全独立，不绑定任何外部桥接仓。如需编写可选伴生脚本（例如免 CORS 转发），仅需实现以下最小接口：</p>
        <pre>window.__PURELUKER_BRIDGE__ = {
  protocolVersion: 1,
  name: 'my-companion-bridge',
  capabilities: ['chatCompletions', 'fetch'],
  async chatCompletions(payload, { signal }) {
    return new Response(/* JSON or SSE */);
  },
  async fetch(url, init) {
    return fetch(url, init);
  },
};</pre>
      </section>

      <section id="unavailable-features">
        <h2>能力矩阵与明确不可用清单</h2>
        <p>本表由 <code>scripts/generate-docs.mjs</code> 直接读取 <code>src/shim/capabilities.ts</code> 与 <code>shim/route-manifest.json</code> 自动生成。写操作遇后端依赖路由一律返回 HTTP <code>501</code> 与 <code>code: "PURELUKER_BACKEND_REQUIRED"</code>，绝不静默伪造成功。</p>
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
        <h2>上游需后端 / 未前端化路由分组（自动扫描）</h2>
        <p>当前共 <strong>${backendOnlyRoutes.length}</strong> 条上游路由尚未在纯前端实现或明确需要后端能力（点击右上角切换「原生后端直连」即可完整使用）：</p>
        ${groupCards}
      </section>

      <section id="deployment">
        <h2>部署方式与纯胶水 CI 策略</h2>
        <ul>
          <li><strong>GitHub Pages</strong>：推送 <code>main</code> 后由 CI 拉取上游、全量替换 16 种语言包品牌文案、跑通 E2E 后自动发布应用与本 Docs 站。</li>
          <li><strong>Docker (GHCR)</strong>：CI 自动构建并推送 <code>ghcr.io/&lt;owner&gt;/pureluker:0.0.1</code> 与 <code>:latest</code>（基于 <code>nginx:alpine</code>）。</li>
          <li><strong>静态平台</strong>：Cloudflare Pages / Vercel / Netlify 构建命令 <code>npm ci &amp;&amp; npm run fetch-upstream &amp;&amp; npm run build</code>，输出目录 <code>dist/web</code>。</li>
          <li><strong>版本策略</strong>：统一锁定 <code>0.0.1</code>，Release 始终仅保留唯一一个滚动覆盖的 <code>0.0.1</code> prerelease；代码仓严禁提交 <code>dist/</code> 或上游源码。</li>
        </ul>
      </section>
    </main>
  </div>

  <footer>
    PureLuker (0.0.1) · 上游前端与文档主题风格参考 <a href="https://github.com/funnycups/Luker" target="_blank" rel="noopener">funnycups/Luker</a> (AGPL-3.0) · 图标保留上游黑白矢量剪影原色
  </footer>
</body>
</html>
`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, html, 'utf8');
  console.log(`[generate-docs] Generated Luker-style dark docs site: ${OUT_PATH} (${manifest.implementedCount}/${manifest.totalRoutes} actual routes implemented).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await generateDocsSite();
}
