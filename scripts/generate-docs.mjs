import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'shim', 'route-manifest.json');
const PKG_PATH = path.join(ROOT, 'package.json');
const OUT_PATH = path.join(ROOT, 'docs-site', 'index.html');
const OUT_CN_PATH = path.join(ROOT, 'docs-site', 'index_cn.html');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CAPABILITIES = [
  {
    labelZh: '原版后端直跑（设置/账户/角色/聊天/世界书/预设/扩展扫描）',
    labelEn: 'Upstream Backend Runtime (Settings / Users / Characters / Chats / World Info / Extensions)',
    routePrefixes: ['/api/settings/*', '/api/users/*', '/api/characters/*', '/api/chats/*', '/api/worldinfo/*', '/api/extensions/discover'],
    status: 'available',
    detailZh: '直接执行上游 Node.js Express 后端源码，读写 IndexedDB VFS，零手写业务路由。',
    detailEn: 'Runs upstream Express backend logic directly in-browser over IndexedDB VFS with zero rewritten business routes.',
    workaroundZh: '纯浏览器开箱即用。',
    workaroundEn: 'Works out of the box in pure browser mode.',
  },
  {
    labelZh: '模型生成与流式传输（直连 CORS / 代理桥 / 扩展桥）',
    labelEn: 'Model Generation & SSE Streaming (Direct CORS / Proxy / Extension Bridge)',
    routePrefixes: ['/api/backends/chat-completions/*', '/api/backends/text-completions/*', '/proxy/*'],
    status: 'bridge_or_backend',
    detailZh: '上游 node-fetch 自动接管至浏览器直连、无状态代理或原生客户端 HTTP 桥，完整保留 SSE 流式响应。',
    detailEn: 'Routes upstream fetch calls through direct CORS, stateless proxy, browser extension bridge, or native Tauri HTTP with full SSE streaming.',
    workaroundZh: '直连支持 CORS 的 API，或启用无状态代理 / 浏览器扩展桥 / 桌面与移动端原生客户端。',
    workaroundEn: 'Use a CORS-enabled API, stateless proxy, browser extension bridge, or native Desktop/Mobile shell.',
  },
  {
    labelZh: '图片处理（头像/角色卡/缩略图）',
    labelEn: 'Image Processing (Avatars / Character Cards / Thumbnails)',
    routePrefixes: ['/thumbnail', '/api/avatars/*', '/api/characters/import'],
    status: 'available',
    detailZh: '浏览器原生 createImageBitmap + OffscreenCanvas 适配替代原版 Jimp。',
    detailEn: 'Uses native browser createImageBitmap and OffscreenCanvas in place of server-side Jimp.',
    workaroundZh: '纯浏览器开箱即用。',
    workaroundEn: 'Works out of the box in pure browser mode.',
  },
  {
    labelZh: '宿主机独占能力（Git 扩展安装 / 本地子进程 / 局域网监听）',
    labelEn: 'Host-Only Capabilities (Git Extension Install / Subprocesses / LAN Server)',
    routePrefixes: ['/api/extensions/install', '/api/plugins/*'],
    status: 'backend_required',
    detailZh: '受限于浏览器沙箱，模块边界显式返回 HTTP 501 并引导连接原生或 Headless 后端。',
    detailEn: 'Constrained by the browser sandbox; returns HTTP 501 explicitly and guides users to connect a native or Headless backend.',
    workaroundZh: '切换「原生 / Headless 后端直连」模式。',
    workaroundEn: 'Switch to Native / Headless Backend mode.',
  },
];

const BADGE_ZH = {
  available: '<span class="badge b-ok">可用</span>',
  bridge_or_backend: '<span class="badge b-warn">需 API / 代理 / 桥</span>',
  degraded: '<span class="badge b-warn">近似降级</span>',
  backend_required: '<span class="badge b-bad">需后端 (501)</span>',
};

const BADGE_EN = {
  available: '<span class="badge b-ok">Available</span>',
  bridge_or_backend: '<span class="badge b-warn">API / Proxy / Bridge</span>',
  degraded: '<span class="badge b-warn">Degraded</span>',
  backend_required: '<span class="badge b-bad">Backend Required (501)</span>',
};

const SHARED_STYLES = `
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
      --info: #60A5FA;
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
    .lang-bar {
      text-align: right; font-size: 12px; padding: 6px 24px;
      border-bottom: 1px solid var(--border); background: #16161a;
    }
    .lang-bar a { color: var(--brand); text-decoration: none; }
    .lang-bar strong { color: var(--text); }
    .nav {
      max-width: 1320px; margin: 0 auto; padding: 12px 24px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand { display: flex; align-items: center; gap: 10px; color: var(--text); text-decoration: none; font-weight: 700; font-size: 16px; }
    .brand img { width: 24px; height: 24px; }
    .nav-links { display: flex; gap: 18px; flex-wrap: wrap; font-size: 14px; }
    .nav-links a { color: var(--text-2); text-decoration: none; }
    .nav-links a:hover { color: var(--brand); }
    .layout {
      max-width: 1320px; margin: 0 auto; padding: 28px 24px 72px;
      display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 32px;
    }
    aside { position: sticky; top: 72px; align-self: start; border-right: 1px solid var(--border); padding-right: 16px; font-size: 13px; }
    aside h3 { margin: 18px 0 8px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
    aside a { display: block; padding: 4px 0; color: var(--text-2); text-decoration: none; }
    aside a:hover { color: var(--brand); }
    .hero { padding: 8px 0 28px; border-bottom: 1px solid var(--border); }
    .hero-name {
      margin: 0; font-family: var(--font-serif); font-size: 46px; font-weight: 700; letter-spacing: -0.03em;
      background: linear-gradient(145deg, #2DD4BF 0%, #5EEAD4 42%, #FBBF24 100%);
      -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
    }
    .hero-tagline { margin: 8px 0 18px; font-size: 17px; color: var(--text-2); max-width: 780px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--brand); border-radius: 4px; padding: 12px 14px; }
    .stat.warn { border-left-color: var(--accent); }
    .stat.bad { border-left-color: var(--bad); }
    .stat .num { font-family: var(--font-mono); font-size: 24px; font-weight: 700; color: var(--text); }
    .stat .lbl { font-size: 12px; color: var(--muted); }
    section { margin-top: 40px; scroll-margin-top: 72px; }
    h2 { margin: 0 0 12px; font-family: var(--font-serif); font-size: 26px; font-weight: 700; color: var(--text); border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    h3 { margin: 22px 0 10px; font-size: 17px; color: var(--text); }
    p, li { color: var(--text-2); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }
    .card { background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--brand); border-radius: 4px; padding: 16px 18px; }
    .card:hover { border-left-color: var(--accent); }
    .card h4 { margin: 0 0 6px; font-size: 15px; color: var(--text); }
    .callout {
      background: var(--bg-soft); border: 1px solid var(--border); border-left: 3px solid var(--accent);
      border-radius: 4px; padding: 14px 16px; margin: 14px 0; font-size: 14px; color: var(--text-2);
    }
    .table-wrap {
      width: 100%;
      overflow-x: auto;
      margin: 14px 0;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: var(--bg-soft);
    }
    .table-wrap table {
      margin: 0;
      border: none;
      border-radius: 0;
    }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; background: var(--bg-soft); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; font-size: 13px; }
    .matrix-wide { min-width: 1080px; }
    th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
    th { background: var(--bg-mute); color: var(--text); font-weight: 600; white-space: nowrap; }
    tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: rgba(255, 255, 255, 0.02); }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
    .b-ok { background: rgba(74, 222, 128, 0.14); color: var(--ok); }
    .b-warn { background: rgba(251, 191, 36, 0.14); color: var(--accent); }
    .b-bad { background: rgba(248, 113, 113, 0.14); color: var(--bad); }
    .b-info { background: rgba(96, 165, 250, 0.14); color: var(--info); }
    .muted { color: var(--muted); font-size: 12px; }
    code, pre { font-family: var(--font-mono); background: #121216; border: 1px solid var(--border); border-radius: 4px; }
    code { padding: 1px 5px; font-size: 12px; color: #C7E8E4; }
    pre { padding: 12px 14px; overflow-x: auto; font-size: 12.5px; color: #E2E8F0; line-height: 1.6; }
    .route-group { background: var(--bg-soft); border: 1px solid var(--border); border-radius: 4px; padding: 12px 14px; margin-bottom: 10px; }
    .route-group-head { display: flex; justify-content: space-between; margin-bottom: 6px; }
    .route-list { display: flex; flex-wrap: wrap; gap: 6px; }
    a { color: var(--brand); }
    footer { border-top: 1px solid var(--border); padding: 22px; text-align: center; color: var(--muted); font-size: 13px; }
    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
      aside { position: static; border-right: none; border-bottom: 1px solid var(--border); padding-bottom: 12px; }
    }
`;

function renderRouteGroups(backendOnlyRoutes, unitLabel) {
  const routeGroups = new Map();
  for (const [r, st] of backendOnlyRoutes) {
    const group = r.split('/').slice(0, 3).join('/');
    if (!routeGroups.has(group)) routeGroups.set(group, []);
    routeGroups.get(group).push({ route: r, status: st });
  }
  return Array.from(routeGroups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([group, items]) => {
      const sample = items.slice(0, 8).map((i) => `<code>${esc(i.route)}</code>`).join(' ');
      const extra = items.length > 8 ? ` <span class="muted">… (+${items.length - 8})</span>` : '';
      return `<div class="route-group"><div class="route-group-head"><strong>${esc(group)}</strong><span class="muted">${items.length} ${unitLabel}</span></div><div class="route-list">${sample}${extra}</div></div>`;
    })
    .join('\n');
}

function buildHtmlZh({ ver, manifest, capRows, backendOnlyRoutes, groupCards }) {
  return `<!DOCTYPE html>
<html lang="zh-CN" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PureLuker &amp; PureTavern 文档</title>
  <link rel="icon" type="image/svg+xml" href="../favicon-dark.svg" />
  <style>${SHARED_STYLES}  </style>
</head>
<body>
  <div class="lang-bar"><a href="./index.html">English</a> | <strong>简体中文</strong></div>
  <header>
    <div class="nav">
      <a class="brand" href="../">
        <img src="../favicon-dark.svg" alt="PureLuker" />
        <span>PureLuker Docs · v${esc(ver)}</span>
      </a>
      <nav class="nav-links">
        <a href="#distribution-matrix">全景矩阵</a>
        <a href="#cors-matrix">跨域方案</a>
        <a href="#backend-matrix">前后端与 Headless</a>
        <a href="#modes">运行模式</a>
        <a href="#unavailable-features">能力清单</a>
        <a href="#deployment">部署与校验</a>
        <a href="../">返回应用</a>
      </nav>
    </div>
  </header>

  <div class="layout">
    <aside>
      <h3>架构与模式</h3>
      <a href="#overview">双轨纯胶水定位</a>
      <a href="#modes">三种运行模式</a>
      <a href="#openai-interop">标准 OpenAI 接入</a>
      <a href="#fetch-interceptor">外部拦截器时序</a>
      <h3>全景兼容矩阵</h3>
      <a href="#distribution-matrix">载体 × 渠道 × 能力 × 跨域</a>
      <a href="#cors-matrix">跨域（CORS）方案对照</a>
      <a href="#backend-matrix">前后端与 Headless 后端</a>
      <a href="#singlefile-matrix">Single-File 协议边界</a>
      <a href="#mobile-keepalive">移动端与保活边界</a>
      <h3>路由与能力</h3>
      <a href="#unavailable-features">核心能力矩阵</a>
      <a href="#backend-routes">需后端路由分组</a>
      <h3>交付与校验</h3>
      <a href="#verification">Hash 校验与备份</a>
      <a href="#deployment">版本轨与部署方式</a>
    </aside>

    <main>
      <div class="hero" id="overview">
        <h1 class="hero-name">PureLuker &amp; PureTavern</h1>
        <p class="hero-tagline">面向 <code>funnycups/Luker</code>（<strong>PureLuker / PL</strong>）与 <code>SillyTavern</code>（<strong>PureTavern / PT</strong>）的双路并行、零后端纯前端与多平台薄壳交付方案。完整保留上游原生接口与扩展生态，不发明私有桥接协议，全量产物由 CI 编译与溯源发布。</p>
        <div class="callout">
          <strong>浏览器扩展提示</strong>：如需配合第三方浏览器扩展或用户脚本运行，请使用<strong>纯前端 + 真实浏览器</strong>（GitHub Pages / 自托管静态服 / Docker 静态版 / CLI 本地启动）。桌面端与移动端薄壳基于系统 WebView，无法安装 Chrome / Edge 浏览器扩展。
        </div>
        <div class="stats">
          <div class="stat"><div class="num">${manifest.totalRoutes}</div><div class="lbl">上游扫描路由总数</div></div>
          <div class="stat"><div class="num">${manifest.implementedCount}</div><div class="lbl">已真实前端化路由</div></div>
          <div class="stat warn"><div class="num">${manifest.readonlyEmptyCount}</div><div class="lbl">只读安全空探测</div></div>
          <div class="stat bad"><div class="num">${manifest.backendRequiredCount}</div><div class="lbl">明确需后端 (501)</div></div>
          <div class="stat warn"><div class="num">${manifest.degradedCount}</div><div class="lbl">待前端化 / 降级</div></div>
        </div>
      </div>

      <section id="distribution-matrix">
        <h2>载体形态 × 分发渠道 × 能力 × 跨域（CORS）全景二维矩阵</h2>
        <p>下表汇总 PureLuker（PL）与 PureTavern（PT）在全部载体形态与社区分发渠道下的交付物、存储持久化、跨域能力、扩展支持与离线/保活边界。</p>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>载体形态</th>
                <th>分发渠道</th>
                <th>PL / PT 双轨交付</th>
                <th>持久化 &amp; SW</th>
                <th>跨域（CORS）能力</th>
                <th>ST 扩展 &amp; 浏览器扩展</th>
                <th>离线与保活边界</th>
                <th>校验与更新</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>在线 Web / PWA</strong></td>
                <td>GitHub Pages、Vercel、Netlify、Cloudflare Pages</td>
                <td>同域双路径：<code>/</code>（PL）与 <code>/st/</code>（PT），独立 IndexedDB 共存</td>
                <td><span class="badge b-ok">完整</span><br/>IndexedDB + HTTPS SW</td>
                <td><span class="badge b-warn">受浏览器限制</span><br/>直连需目标放行 CORS，否则走代理桥或扩展桥</td>
                <td>ST 扩展完整；<strong>真实浏览器完整支持 MV3 扩展与油猴</strong></td>
                <td>PWA 缓存可离线启动；桌面关睡眠标签可驻留，移动端切后台易挂起</td>
                <td>随托管平台自动更新；可查 <code>build-meta.json</code></td>
              </tr>
              <tr>
                <td><strong>静态 Web 压缩包</strong><br/><span class="muted">自托管 / 局域网</span></td>
                <td>GitHub Releases（<code>*-web.zip</code>）、Scoop Bucket</td>
                <td><code>PureLuker-&lt;ver&gt;-web.zip</code><br/><code>PureTavern-&lt;ver&gt;-web.zip</code></td>
                <td><span class="badge b-ok">完整</span><br/>HTTPS 或 <code>localhost</code> 下完整支持</td>
                <td><span class="badge b-warn">受浏览器限制</span><br/>与反代/后端同源部署时可直接零 CORS 转发</td>
                <td>ST 扩展完整；真实浏览器完整支持浏览器扩展与脚本</td>
                <td>局域网/本机完全离线可用；保活边界同浏览器</td>
                <td><code>SHA256SUMS.txt</code> + SLSA；Scoop 支持自动校验更新</td>
              </tr>
              <tr>
                <td><strong>CLI 一键启动</strong><br/><span class="muted">Node.js</span></td>
                <td>npm（<code>@jiozhaoyue/pureluker</code>）、Clone 源码（<code>start.sh</code> / <code>Start.bat</code>）</td>
                <td><code>npx @jiozhaoyue/pureluker</code> 本地静态服；源码支持 <code>--target=luker|sillytavern</code></td>
                <td><span class="badge b-ok">完整</span><br/>本机 <code>localhost</code> 完整支持</td>
                <td><span class="badge b-ok">内置可选代理</span><br/>一键附带本地无状态 CORS 代理并透传 SSE</td>
                <td>ST 扩展完整；调用系统浏览器，完整支持浏览器扩展</td>
                <td>本机完全离线可用；桌面浏览器保活友好</td>
                <td>npm <code>--provenance</code> 溯源；源码 <code>UpdateAndStart</code> 更新</td>
              </tr>
              <tr>
                <td><strong>Docker 静态镜像</strong></td>
                <td>GHCR（<code>ghcr.io/jiozhaoyue/pureluker</code>）、Docker Compose</td>
                <td>单镜像多架构（<code>amd64</code> / <code>arm64</code>）同时挂载 <code>/</code>（PL）与 <code>/st/</code>（PT）</td>
                <td><span class="badge b-ok">完整</span><br/>经 <code>http(s)://</code> 完整支持</td>
                <td><span class="badge b-ok">Compose 内置代理</span><br/><code>--profile proxy</code> 同步拉起无状态 CORS 代理</td>
                <td>ST 扩展完整；真实浏览器访问，完整支持浏览器扩展</td>
                <td>服务器/NAS 局域网完全离线可用；保活边界同浏览器</td>
                <td>OCI Digest 钉死；按 <code>:latest</code> / <code>:rc</code> / <code>:dev</code> 更新</td>
              </tr>
              <tr>
                <td><strong>Single-File HTML</strong><br/><span class="muted">Lite / Full</span></td>
                <td>GitHub Releases（<code>*-singlefile-{lite,full}.html</code>）</td>
                <td>PL / PT 均提供 <strong>Lite</strong>（≤ 18 MB）与 <strong>Full</strong>（全量离线，≤ 70 MB）</td>
                <td><span class="badge b-warn">依协议</span><br/><code>http(s)://</code> 完整；<code>file://</code> 受限且无 SW</td>
                <td><span class="badge b-bad">file:// 受阻</span><br/><code>http(s)://</code> 同 Web；<code>file://</code> 为 <code>Origin: null</code></td>
                <td><code>http(s)://</code> 完整；<code>file://</code> 无 SW 拦截，扩展加载受限</td>
                <td><strong>Full 版面向严格气隙离线归档</strong>，单文件零外部依赖</td>
                <td><code>SHA256SUMS.txt</code> + SLSA；手动替换文件升级</td>
              </tr>
              <tr>
                <td><strong>Desktop 客户端</strong><br/><span class="muted">Linux / macOS / Windows × 6</span></td>
                <td>GitHub Releases（<code>.AppImage/.deb/.rpm/.dmg/.exe/.msi</code>）、AUR、Homebrew Cask、WinGet</td>
                <td>独立包名与 <code>identifier</code>（<code>pureluker</code> / <code>puretavern</code>），<strong>支持同机并存</strong></td>
                <td><span class="badge b-ok">完整</span><br/>WebView 独立持久化存储</td>
                <td><span class="badge b-ok">原生破 CORS</span><br/>内置 Tauri 2 Rust HTTP 桥直连任意接口与 SSE</td>
                <td>ST 扩展完整；<strong>WebView 无法安装 Chrome/Edge 浏览器扩展</strong></td>
                <td>离线启动可用；独立桌面进程不易被浏览器休眠冻结</td>
                <td><code>SHA256SUMS.txt</code> + SLSA；AUR / Brew / WinGet 跟随更新</td>
              </tr>
              <tr>
                <td><strong>Android 客户端</strong><br/><span class="muted">Tauri APK</span></td>
                <td>GitHub Releases（<code>*-android-arm64.apk</code>）、Obtainium</td>
                <td>独立包名 <code>pureluker</code> / <code>puretavern</code>，<strong>支持同机并存</strong></td>
                <td><span class="badge b-ok">完整</span><br/>应用私有目录持久化</td>
                <td><span class="badge b-ok">原生破 CORS</span><br/>内置 Tauri 2 Rust HTTP 桥直破 CORS</td>
                <td>ST 扩展完整；WebView 无法加载第三方浏览器扩展</td>
                <td>离线启动可用；长时间锁屏/切后台仍受系统省电策略限制</td>
                <td><code>SHA256SUMS.txt</code> + SLSA；Obtainium 自动追踪 APK 更新</td>
              </tr>
              <tr>
                <td><strong>iOS 客户端</strong><br/><span class="muted">未签名 IPA</span></td>
                <td>GitHub Releases（<code>*-ios-unsigned.ipa</code>）、AltStore / SideStore 源</td>
                <td>独立 Bundle ID，PL 与 PT <strong>支持同机并存</strong></td>
                <td><span class="badge b-ok">完整</span><br/>应用沙箱持久化存储</td>
                <td><span class="badge b-ok">原生破 CORS</span><br/>内置 Tauri 2 Rust HTTP 桥直破 CORS</td>
                <td>ST 扩展完整；iOS 强制 WKWebView，无浏览器扩展</td>
                <td>离线启动可用；切后台数秒至数十秒后系统挂起</td>
                <td>AltStore / SideStore 源追踪；<code>SHA256SUMS.txt</code> 校验</td>
              </tr>
              <tr>
                <td><strong>HarmonyOS 客户端</strong></td>
                <td>GitHub Releases（鸿蒙打包件 / 源码归档）</td>
                <td>独立薄壳，支持挂载 PL 与 PT 路径</td>
                <td><span class="badge b-ok">完整</span><br/>应用沙箱存储</td>
                <td><span class="badge b-info">桥接 / 直连</span><br/>依薄壳桥接策略转发或直连允许 CORS 的目标</td>
                <td>ST 扩展完整；WebView 无法加载浏览器扩展</td>
                <td>离线静态资源可用；后台策略受系统管控</td>
                <td><code>SHA256SUMS.txt</code> + SLSA 溯源</td>
              </tr>
              <tr>
                <td><strong>VS Code 扩展</strong><br/><span class="muted">.vsix</span></td>
                <td>GitHub Releases（<code>*.vsix</code>）、Open VSX、VS Code Marketplace</td>
                <td>内置 WebView 面板，PL / PT 共用跨端桥与目标切换</td>
                <td><span class="badge b-ok">完整</span><br/>IDE 宿主持久化存储</td>
                <td><span class="badge b-ok">宿主层破 CORS</span><br/>由扩展宿主 Node.js 转发，不受浏览器 CORS 限制</td>
                <td>ST 扩展完整；不支持浏览器插件</td>
                <td>随 IDE 本地离线启动与驻留</td>
                <td>扩展市场自动更新或手动安装 <code>.vsix</code></td>
              </tr>
              <tr>
                <td><strong>浏览器扩展 &amp; 油猴</strong><br/><span class="muted">跨域桥辅助件</span></td>
                <td>GitHub Releases（Chromium / Firefox MV3 <code>.zip</code>、<code>.user.js</code>）</td>
                <td><strong>PL 与 PT 通用</strong>，为网页端提供统一跨域传输桥</td>
                <td><span class="badge b-info">无状态桥</span><br/>不存储业务数据</td>
                <td><span class="badge b-ok">CORS 破壁者</span><br/>以扩展权限 / <code>GM_xmlhttpRequest</code> 代理目标请求</td>
                <td>专为真实浏览器 Web / PWA / 自托管版服务，与页面零耦合</td>
                <td>跟随浏览器常驻运行</td>
                <td>Release 下载更新或脚本管理器按 URL 追踪</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="cors-matrix">
        <h2>跨域（CORS）方案与传输路径对照</h2>
        <p>纯前端运行在浏览器时受同源策略约束；根据实际载体与目标 API 是否放行 CORS，可按需选择以下五种传输方案：</p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>传输方案</th>
                <th>适用载体</th>
                <th>突破 CORS</th>
                <th>SSE 流式透传</th>
                <th>适用场景</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>纯前端直连（默认）</strong></td>
                <td>全载体</td>
                <td><span class="badge b-warn">依赖目标放行</span></td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td>直连官方支持 CORS 的模型 API（如官方 Gemini OpenAI 兼容端点）或已配 CORS 的网关</td>
              </tr>
              <tr>
                <td><strong>无状态代理桥（PT/PL v1）</strong></td>
                <td>Web / PWA / CLI / Docker / Single-File</td>
                <td><span class="badge b-ok">是</span></td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td>访问未放行 CORS 的第三方 API 或私有内网模型服务（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>）</td>
              </tr>
              <tr>
                <td><strong>浏览器扩展 / 油猴跨域桥</strong></td>
                <td>真实浏览器（Web / PWA / 自托管）</td>
                <td><span class="badge b-ok">是</span></td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td>无需额外部署代理服务器，在浏览器内通过 MV3 扩展或 <code>GM_xmlhttpRequest</code> 绕过 CORS</td>
              </tr>
              <tr>
                <td><strong>Tauri / IDE 原生 HTTP 桥</strong></td>
                <td>Desktop / Android / iOS / VS Code 扩展</td>
                <td><span class="badge b-ok">是</span></td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td>客户端开箱即用，由 Rust / Node 原生层直发请求，零代理配置</td>
              </tr>
              <tr>
                <td><strong>原生 / Headless 后端转发</strong></td>
                <td>全载体</td>
                <td><span class="badge b-warn">后端放行或配合桥</span></td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td>复用完整宿主机能力（Git 扩展安装、服务器端插件、远程磁盘持久存储）</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="backend-matrix">
        <h2>前后端跨接兼容矩阵（含 Headless ST / Luker 后端）</h2>
        <div class="callout">
          <strong>关于 Headless（无前端静态文件）后端</strong>：若移除 Luker / SillyTavern 后端中的 <code>public/index.html</code>、<code>public/script.js</code> 等前端静态文件，仅保留 <code>default/</code>、<code>config.yaml</code>、<code>data/</code> 与 <code>public/scripts/extensions/third-party/</code>，Node.js Express 进程与全部 <code>/api/*</code> 路由仍可正常运行。此时浏览器直接打开根路径无界面，由 <strong>PureLuker（对接 Headless Luker）</strong> 或 <strong>PureTavern（对接 Headless ST）</strong> 挂载其 <code>/api/*</code> 即可满血运行。
        </div>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>前端 / 壳体</th>
                <th>无后端（纯前端 IndexedDB）</th>
                <th>带前端的 Luker 后端</th>
                <th>Headless Luker 后端</th>
                <th>带前端的 ST 后端</th>
                <th>Headless ST 后端</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PureLuker（Web / HTML / App）</strong></td>
                <td><span class="badge b-ok">原生满血</span></td>
                <td><span class="badge b-ok">满血</span>（转发 <code>/api/*</code> 或直连）</td>
                <td><span class="badge b-ok">满血</span>（自带完整 Luker 前端挂载 <code>/api/*</code>）</td>
                <td><span class="badge b-warn">部分兼容</span>（Luker 独有路由 404，建议改用 PT）</td>
                <td><span class="badge b-warn">部分兼容</span>（应改用 PureTavern）</td>
              </tr>
              <tr>
                <td><strong>PureTavern（Web / HTML / App）</strong></td>
                <td><span class="badge b-ok">原生满血</span>（ST 完整纯前端）</td>
                <td><span class="badge b-warn">基础兼容</span>（ST <code>/api/*</code> 可通，不含 Luker 独有功能）</td>
                <td><span class="badge b-warn">基础兼容</span>（同左）</td>
                <td><span class="badge b-ok">原生满血</span>（转发 <code>/api/*</code> 或直连）</td>
                <td><span class="badge b-ok">原生满血</span>（自带完整 ST 前端挂载 <code>/api/*</code>）</td>
              </tr>
              <tr>
                <td><strong>原版 Luker Full App</strong></td>
                <td><span class="badge b-info">不适用</span>（内置 Node 后端）</td>
                <td><span class="badge b-ok">原生满血</span></td>
                <td><span class="badge b-bad">不可直连导航</span>（无页面可加载）</td>
                <td>WebView 可开 ST 页，无 Luker 桥</td>
                <td><span class="badge b-bad">不可用</span>（无前端可加载）</td>
              </tr>
              <tr>
                <td><strong>原版 Luker Lite App</strong></td>
                <td><span class="badge b-bad">不支持</span>（无后端无前端）</td>
                <td><span class="badge b-ok">原生满血</span>（纯 WebView 壳）</td>
                <td><span class="badge b-bad">不可用</span>（Lite 不自带前端）</td>
                <td>可开 ST 原生页，无 ST 专属适配</td>
                <td><span class="badge b-bad">不可用</span>（Lite 不自带前端）</td>
              </tr>
              <tr>
                <td><strong>ST 原生前端 / ST App</strong></td>
                <td><span class="badge b-info">不适用</span></td>
                <td>基础 <code>/api/*</code> 兼容；WebView 壳直连可加载 Luker 页</td>
                <td>基础 <code>/api/*</code> 兼容（无 Luker 独有功能）</td>
                <td><span class="badge b-ok">原生满血</span></td>
                <td>自带 ST 前端则满血；纯 WebView 壳不可用</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="singlefile-matrix">
        <h2>Single-File HTML 版本划分与打开协议边界</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>HTML 形态</th>
                <th>打开协议</th>
                <th>IndexedDB 持久化</th>
                <th>Service Worker（含第三方扩展）</th>
                <th>跨域（CORS）与连接后端</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PL / PT Single-File Lite</strong>（≤ 18 MB）</td>
                <td><code>http(s)://</code>（含 <code>localhost</code>）</td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td><span class="badge b-ok">完整支持</span>（需 HTTPS 或 <code>localhost</code>）</td>
                <td>完整支持（需目标放行 CORS 或配代理/扩展桥）</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Full</strong>（≤ 70 MB）</td>
                <td><code>http(s)://</code>（含 <code>localhost</code>）</td>
                <td><span class="badge b-ok">完整支持</span></td>
                <td><span class="badge b-ok">完整支持</span>（需 HTTPS 或 <code>localhost</code>）</td>
                <td>完整支持，且自带全量离线 chunk，面向气隙离线归档</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Lite / Full</strong></td>
                <td><code>file://</code> 直接双击</td>
                <td><span class="badge b-warn">受限</span>（浏览器隔离策略不一）</td>
                <td><span class="badge b-bad">不支持</span></td>
                <td><span class="badge b-bad">受阻</span>（<code>Origin: null</code> 被多数后端 CORS 拦截）</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="modes">
        <h2>三种标准运行模式</h2>
        <div class="grid">
          <div class="card">
            <h4>1. 纯前端直连（默认）</h4>
            <p>全部数据保存在浏览器 <code>IndexedDB</code>，使用原生 Custom OpenAI-compatible 表单直连任意支持 CORS 的标准 API（含官方 Gemini 接口）。</p>
          </div>
          <div class="card">
            <h4>2. 远程 / 本地代理（PT/PL v1）</h4>
            <p>兼容 <code>pure-tavern-generation-proxy</code> 与 <code>pure-luker-generation-proxy</code> v1 协议（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>），用于绕过 CORS 并透传 SSE。</p>
          </div>
          <div class="card">
            <h4>3. 原生 / Headless 后端直连</h4>
            <p>填入运行中的 SillyTavern / Luker / Headless 后端 URL 与可选 Bearer Token，将 <code>/api/*</code> 直接转发至目标后端。</p>
          </div>
        </div>
      </section>

      <section id="openai-interop">
        <h2>标准 OpenAI 兼容 / 官方 Gemini API 接入</h2>
        <p>任何遵循标准 <code>/v1/chat/completions</code> 与 <code>/v1/models</code> 的服务（官方 API、本地代理、网关）均可直接接入，无需专属适配：</p>
        <pre>Base URL: https://generativelanguage.googleapis.com/v1beta/openai
API Key : Google AI Studio / Google Cloud 申请的官方 Gemini API Key
Model   : gemini-2.5-pro / gemini-2.5-flash</pre>
      </section>

      <section id="fetch-interceptor">
        <h2>可选：外部浏览器扩展 / 脚本如何零改动对接</h2>
        <p>浏览器沙箱禁止网页监听本地 HTTP 端口（<code>127.0.0.1</code>）。若需在纯浏览器内对接自定义传输层，无需私有全局变量，遵循标准 HTTP <code>fetch</code> 契约即可：</p>
        <ol>
          <li>在原生 API 连接面板选择 <code>Chat Completion → Custom (OpenAI-compatible)</code>，传输模式保持「纯前端直连」。</li>
          <li><strong>Custom Endpoint URL</strong> 填写与外部脚本约定的 HTTPS 占位地址（例如 <code>https://example-bridge.invalid/v1</code>，RFC 2606 保留域）；<strong>API Key</strong> 填约定口令。</li>
          <li>外部脚本通过 <strong><code>document_start</code></strong>（MV3 需 <code>world: "MAIN"</code> + <code>run_at: "document_start"</code>，油猴需 <code>@run-at document-start</code>）在 <code>pureluker-shim.js</code> 之前包裹 <code>globalThis.fetch</code>。</li>
          <li>命中约定地址的 <code>POST /v1/chat/completions</code>（及可选 <code>GET /v1/models</code>）时返回标准 <code>Response</code>（JSON 或 <code>text/event-stream</code> SSE 流）；其余请求原样透传。</li>
        </ol>
        <pre>Luker / ST 原生 UI
  └─ POST /api/backends/chat-completions/generate
       └─ PureLuker / PureTavern smartFetch
            └─ nativeFetch("https://example-bridge.invalid/v1/chat/completions", ...)
                 └─ 外部脚本 document_start 拦截并返回标准 Response / SSE</pre>
      </section>

      <section id="mobile-keepalive">
        <h2>桌面 / 移动端与后台保活物理边界</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>平台</th>
                <th>PWA 支持</th>
                <th>扩展 / 脚本能力</th>
                <th>后台保活现实边界</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>桌面端 Edge / Chrome</strong></td>
                <td>支持安装为独立应用窗口</td>
                <td>完整支持 MV3 扩展与用户脚本</td>
                <td>将站点加入浏览器「从不置于睡眠状态」排除列表后可长期后台驻留。</td>
              </tr>
              <tr>
                <td><strong>Android Edge Canary / Firefox</strong></td>
                <td>支持添加到主屏幕</td>
                <td>部分支持扩展或脚本</td>
                <td>关闭电池优化并锁定后台可降低回收概率，但锁屏/长时间切 App 后仍可能冻结后台 JS。</td>
              </tr>
              <tr>
                <td><strong>Android 原生 Chrome / iOS</strong></td>
                <td>支持 PWA</td>
                <td>不支持标准扩展（iOS 强制 WebKit）</td>
                <td>切后台数秒至数十秒即挂起网页 JS。严格不断流需依赖后端异步生成或原生前台服务。</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="unavailable-features">
        <h2>核心能力域与明确不可用清单</h2>
        <p>由 <code>scripts/generate-docs.mjs</code> 读取 <code>shim/route-manifest.json</code> 自动生成。写操作遇后端依赖路由一律返回 HTTP <code>501</code> 与 <code>code: "PURELUKER_BACKEND_REQUIRED"</code>，绝不静默伪造成功。</p>
        <div class="table-wrap">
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
        </div>
      </section>

      <section id="backend-routes">
        <h2>未还原 / 需后端的上游路由分组（自动扫描）</h2>
        <p>当前共 <strong>${backendOnlyRoutes.length}</strong> 条上游路由需后端支持（含 <strong>${manifest.backendRequiredCount}</strong> 条明确 <code>501</code> 需后端与 <strong>${manifest.degradedCount}</strong> 条待评估/降级）。切换「原生 / Headless 后端直连」即可完整使用：</p>
        ${groupCards}
      </section>

      <section id="verification">
        <h2>二进制校验、Hash 清单与数据备份</h2>
        <ul>
          <li><strong>SHA-256 校验</strong>：每次 Release 附带 <code>SHA256SUMS.txt</code>，Linux 运行 <code>sha256sum -c SHA256SUMS.txt --ignore-missing</code>，macOS 运行 <code>shasum -a 256 -c SHA256SUMS.txt --ignore-missing</code>，Windows PowerShell 运行 <code>Get-FileHash .\\PureLuker-*.exe -Algorithm SHA256</code> 核对。</li>
          <li><strong>SLSA 构建溯源</strong>：CI 通过 <code>actions/attest-build-provenance@v2</code> 为全部 Release 产物签发无密钥溯源证明，执行 <code>gh attestation verify &lt;产物&gt; --repo jiozhaoyue/PureLuker</code> 即可验真。</li>
          <li><strong>Docker Digest 钉死</strong>：生产环境建议使用 <code>ghcr.io/jiozhaoyue/pureluker@sha256:&lt;digest&gt;</code>，或依据 <code>upstream.lock.json</code> 本地源码复现构建。</li>
          <li><strong>IndexedDB 备份与迁移</strong>：纯前端数据保存在浏览器 <code>IndexedDB</code>（含 PNG <code>tEXt</code> 角色卡），清理站点数据会清空记录；请定期在内置设置面板导出 JSON 快照。</li>
        </ul>
      </section>

      <section id="deployment">
        <h2>三轨版本、一键启动与部署方式</h2>
        <ul>
          <li><strong>正式版（Stable）</strong>：<code>vX.Y.Z</code> Tag，产出 PL + PT 全套 Web / Single-File / Desktop / Mobile / 扩展产物与 Docker <code>:X.Y.Z</code> / <code>:latest</code>。</li>
          <li><strong>预览版（Prerelease）</strong>：<code>vX.Y.Z-{alpha,beta,rc}.N</code> Tag，标记 GitHub Prerelease 与对应 Docker 渠道标签（不覆盖 <code>:latest</code>）。</li>
          <li><strong>开发版（Dev）</strong>：<code>main</code> 分支持续更新 GitHub Pages（<code>/</code> 与 <code>/st/</code>）及 Docker <code>:dev</code>。</li>
          <li><strong>Clone 一键启动</strong>：Linux/macOS 运行 <code>./start.sh</code>（更新：<code>./UpdateAndStart.sh</code>）；Windows 运行 <code>Start.bat</code> / <code>UpdateAndStart.bat</code>。</li>
          <li><strong>Docker 两种模式</strong>：预构建镜像 <code>docker compose up -d</code>（<code>PURELUKER_TAG=latest|rc|beta|dev</code>）；源码构建 <code>docker compose -f docker-compose.dev.yml up --build -d</code>；加 <code>--profile proxy</code> 同步启无状态 CORS 代理。</li>
          <li><strong>静态平台自托管</strong>：Cloudflare Pages / Vercel / Netlify 构建命令 <code>npm ci &amp;&amp; npm run fetch-upstream &amp;&amp; npm run build</code>，输出目录 <code>dist/web</code>。</li>
        </ul>
      </section>
    </main>
  </div>

  <footer>
    PureLuker &amp; PureTavern (<code>AGPL-3.0-only</code>) · <a href="https://github.com/jiozhaoyue/PureLuker" target="_blank" rel="noopener">GitHub</a> · <a href="https://github.com/funnycups/Luker" target="_blank" rel="noopener">funnycups/Luker</a> · <a href="https://github.com/SillyTavern/SillyTavern" target="_blank" rel="noopener">SillyTavern</a> · <a href="../LICENSE" target="_blank" rel="noopener">LICENSE</a> · <a href="../THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">THIRD_PARTY_NOTICES</a>
  </footer>
</body>
</html>
`;
}

function buildHtmlEn({ ver, manifest, capRowsEn, backendOnlyRoutes, groupCardsEn }) {
  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PureLuker &amp; PureTavern Docs</title>
  <link rel="icon" type="image/svg+xml" href="../favicon-dark.svg" />
  <style>${SHARED_STYLES}  </style>
</head>
<body>
  <div class="lang-bar"><strong>English</strong> | <a href="./index_cn.html">简体中文</a></div>
  <header>
    <div class="nav">
      <a class="brand" href="../">
        <img src="../favicon-dark.svg" alt="PureLuker" />
        <span>PureLuker Docs · v${esc(ver)}</span>
      </a>
      <nav class="nav-links">
        <a href="#distribution-matrix">Full Matrix</a>
        <a href="#cors-matrix">CORS Guide</a>
        <a href="#backend-matrix">Backends &amp; Headless</a>
        <a href="#modes">Modes</a>
        <a href="#unavailable-features">Capabilities</a>
        <a href="#deployment">Deploy &amp; Verify</a>
        <a href="../">Back to App</a>
      </nav>
    </div>
  </header>

  <div class="layout">
    <aside>
      <h3>Architecture</h3>
      <a href="#overview">Dual-Track Overview</a>
      <a href="#modes">Three Runtime Modes</a>
      <a href="#openai-interop">OpenAI / Gemini API</a>
      <a href="#fetch-interceptor">External Fetch Bridge</a>
      <h3>Compatibility Matrices</h3>
      <a href="#distribution-matrix">Form Factor × Channel × CORS</a>
      <a href="#cors-matrix">CORS &amp; Transport Options</a>
      <a href="#backend-matrix">Frontend × Backend &amp; Headless</a>
      <a href="#singlefile-matrix">Single-File Protocol Limits</a>
      <a href="#mobile-keepalive">Mobile &amp; Keep-Alive</a>
      <h3>Routes &amp; Capabilities</h3>
      <a href="#unavailable-features">Capability Matrix</a>
      <a href="#backend-routes">Backend-Required Routes</a>
      <h3>Delivery</h3>
      <a href="#verification">Checksums &amp; Backup</a>
      <a href="#deployment">Release Tracks &amp; Deploy</a>
    </aside>

    <main>
      <div class="hero" id="overview">
        <h1 class="hero-name">PureLuker &amp; PureTavern</h1>
        <p class="hero-tagline">Dual-track, zero-backend static Web/PWA and multi-platform thin shells for <code>funnycups/Luker</code> (<strong>PureLuker / PL</strong>) and <code>SillyTavern</code> (<strong>PureTavern / PT</strong>). Preserves upstream interfaces and extension compatibility without proprietary bridge protocols, built reproducibly in CI.</p>
        <div class="callout">
          <strong>Browser Extensions Notice</strong>: To use third-party browser extensions or userscripts, run the <strong>pure frontend inside a real browser</strong> (GitHub Pages, self-hosted static server, Docker, or CLI). Desktop and mobile thin shells use system WebViews and cannot load Chrome/Edge extensions.
        </div>
        <div class="stats">
          <div class="stat"><div class="num">${manifest.totalRoutes}</div><div class="lbl">Scanned Upstream Routes</div></div>
          <div class="stat"><div class="num">${manifest.implementedCount}</div><div class="lbl">In-Browser Routes</div></div>
          <div class="stat warn"><div class="num">${manifest.readonlyEmptyCount}</div><div class="lbl">Read-Only Safe Probes</div></div>
          <div class="stat bad"><div class="num">${manifest.backendRequiredCount}</div><div class="lbl">Backend Required (501)</div></div>
          <div class="stat warn"><div class="num">${manifest.degradedCount}</div><div class="lbl">Degraded / Pending</div></div>
        </div>
      </div>

      <section id="distribution-matrix">
        <h2>Form Factor × Distribution Channel × Capabilities × CORS Matrix</h2>
        <p>Full overview of PureLuker (PL) and PureTavern (PT) deliverables across form factors, distribution channels, persistence, CORS bypass, extensions, offline support, and update verification.</p>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>Form Factor</th>
                <th>Distribution Channels</th>
                <th>PL / PT Deliverables</th>
                <th>Storage &amp; SW</th>
                <th>CORS Capability</th>
                <th>ST Extensions &amp; Browser Ext</th>
                <th>Offline &amp; Keep-Alive</th>
                <th>Verification &amp; Updates</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Hosted Web / PWA</strong></td>
                <td>GitHub Pages, Vercel, Netlify, Cloudflare Pages</td>
                <td>Dual paths on one origin: <code>/</code> (PL) &amp; <code>/st/</code> (PT) with isolated IndexedDB</td>
                <td><span class="badge b-ok">Full</span><br/>IndexedDB + HTTPS SW</td>
                <td><span class="badge b-warn">Browser-Bound</span><br/>Direct requires CORS; otherwise use proxy or extension bridge</td>
                <td>Full ST extensions; <strong>full MV3 &amp; userscript support in real browsers</strong></td>
                <td>PWA offline cache; desktop stays alive when tab sleep is disabled; mobile suspends in background</td>
                <td>Auto-updated on deploy; inspect <code>build-meta.json</code></td>
              </tr>
              <tr>
                <td><strong>Static Web Bundle</strong><br/><span class="muted">Self-Host / LAN</span></td>
                <td>GitHub Releases (<code>*-web.zip</code>), Scoop Bucket</td>
                <td><code>PureLuker-&lt;ver&gt;-web.zip</code><br/><code>PureTavern-&lt;ver&gt;-web.zip</code></td>
                <td><span class="badge b-ok">Full</span><br/>Full over HTTPS or <code>localhost</code></td>
                <td><span class="badge b-warn">Browser-Bound</span><br/>Zero CORS when reverse-proxied same-origin with backend</td>
                <td>Full ST extensions; full browser extension &amp; userscript support</td>
                <td>Fully offline on LAN/localhost; same keep-alive as browser</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; Scoop <code>checkver</code></td>
              </tr>
              <tr>
                <td><strong>CLI Launcher</strong><br/><span class="muted">Node.js</span></td>
                <td>npm (<code>@jiozhaoyue/pureluker</code>), Source Clone (<code>start.sh</code> / <code>Start.bat</code>)</td>
                <td><code>npx @jiozhaoyue/pureluker</code>; source supports <code>--target=luker|sillytavern</code></td>
                <td><span class="badge b-ok">Full</span><br/>Full on <code>localhost</code></td>
                <td><span class="badge b-ok">Built-In Proxy</span><br/>Optional local stateless CORS proxy with SSE streaming</td>
                <td>Full ST extensions; opens in system browser with full extension support</td>
                <td>Fully offline locally; desktop browser keep-alive friendly</td>
                <td>npm <code>--provenance</code>; source <code>UpdateAndStart</code></td>
              </tr>
              <tr>
                <td><strong>Docker Static Image</strong></td>
                <td>GHCR (<code>ghcr.io/jiozhaoyue/pureluker</code>), Docker Compose</td>
                <td>Multi-arch (<code>amd64</code> / <code>arm64</code>) serving both <code>/</code> (PL) and <code>/st/</code> (PT)</td>
                <td><span class="badge b-ok">Full</span><br/>Full over <code>http(s)://</code></td>
                <td><span class="badge b-ok">Compose Proxy</span><br/><code>--profile proxy</code> starts co-located stateless CORS proxy</td>
                <td>Full ST extensions; accessed in real browser with full extension support</td>
                <td>Fully offline on LAN/NAS; same keep-alive as browser</td>
                <td>Pin by OCI Digest; update via <code>:latest</code> / <code>:rc</code> / <code>:dev</code></td>
              </tr>
              <tr>
                <td><strong>Single-File HTML</strong><br/><span class="muted">Lite / Full</span></td>
                <td>GitHub Releases (<code>*-singlefile-{lite,full}.html</code>)</td>
                <td>Both PL &amp; PT ship <strong>Lite</strong> (≤ 18 MB) and <strong>Full</strong> (air-gap offline, ≤ 70 MB)</td>
                <td><span class="badge b-warn">Protocol-Bound</span><br/>Full on <code>http(s)://</code>; restricted on <code>file://</code> (no SW)</td>
                <td><span class="badge b-bad">Blocked on file://</span><br/><code>http(s)://</code> same as Web; <code>file://</code> sends <code>Origin: null</code></td>
                <td>Full on <code>http(s)://</code>; limited on <code>file://</code> without SW</td>
                <td><strong>Full edition targets strict air-gapped archiving</strong></td>
                <td><code>SHA256SUMS.txt</code> + SLSA; manual file replacement</td>
              </tr>
              <tr>
                <td><strong>Desktop App</strong><br/><span class="muted">Linux / macOS / Windows × 6</span></td>
                <td>GitHub Releases (<code>.AppImage/.deb/.rpm/.dmg/.exe/.msi</code>), AUR, Homebrew Cask, WinGet</td>
                <td>Distinct app names &amp; identifiers (<code>pureluker</code> / <code>puretavern</code>), <strong>side-by-side installable</strong></td>
                <td><span class="badge b-ok">Full</span><br/>Dedicated WebView persistence</td>
                <td><span class="badge b-ok">Native Bypass</span><br/>Tauri 2 Rust HTTP bridge bypasses CORS with SSE streaming</td>
                <td>Full ST extensions; <strong>system WebView cannot install browser extensions</strong></td>
                <td>Offline-ready; native desktop process avoids browser tab sleep</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; AUR / Brew / WinGet updates</td>
              </tr>
              <tr>
                <td><strong>Android App</strong><br/><span class="muted">Tauri APK</span></td>
                <td>GitHub Releases (<code>*-android-arm64.apk</code>), Obtainium</td>
                <td>Distinct package IDs <code>pureluker</code> / <code>puretavern</code>, <strong>co-installable</strong></td>
                <td><span class="badge b-ok">Full</span><br/>Private app storage</td>
                <td><span class="badge b-ok">Native Bypass</span><br/>Tauri 2 Rust HTTP bridge bypasses CORS natively</td>
                <td>Full ST extensions; WebView does not support browser extensions</td>
                <td>Offline-ready; background execution subject to Android battery policies</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; Obtainium release tracking</td>
              </tr>
              <tr>
                <td><strong>iOS App</strong><br/><span class="muted">Unsigned IPA</span></td>
                <td>GitHub Releases (<code>*-ios-unsigned.ipa</code>), AltStore / SideStore Source</td>
                <td>Distinct Bundle IDs, <strong>co-installable</strong></td>
                <td><span class="badge b-ok">Full</span><br/>App sandbox storage</td>
                <td><span class="badge b-ok">Native Bypass</span><br/>Tauri 2 Rust HTTP bridge bypasses CORS natively</td>
                <td>Full ST extensions; iOS enforces WKWebView (no browser extensions)</td>
                <td>Offline-ready; iOS suspends background tasks after seconds</td>
                <td>AltStore / SideStore source updates; <code>SHA256SUMS.txt</code></td>
              </tr>
              <tr>
                <td><strong>HarmonyOS App</strong></td>
                <td>GitHub Releases (HarmonyOS package / staged source)</td>
                <td>Thin shell supporting PL &amp; PT targets</td>
                <td><span class="badge b-ok">Full</span><br/>App sandbox storage</td>
                <td><span class="badge b-info">Bridge / Direct</span><br/>Uses shell bridge or CORS-enabled endpoints</td>
                <td>Full ST extensions; WebView does not support browser extensions</td>
                <td>Offline static assets; OS-managed background lifecycle</td>
                <td><code>SHA256SUMS.txt</code> + SLSA provenance</td>
              </tr>
              <tr>
                <td><strong>VS Code Extension</strong><br/><span class="muted">.vsix</span></td>
                <td>GitHub Releases (<code>*.vsix</code>), Open VSX, VS Code Marketplace</td>
                <td>Embedded WebView panel shared by PL &amp; PT</td>
                <td><span class="badge b-ok">Full</span><br/>IDE host storage</td>
                <td><span class="badge b-ok">Host Bypass</span><br/>Forwarded via extension host Node.js layer, bypassing CORS</td>
                <td>Full ST extensions; no browser extensions</td>
                <td>Offline-ready inside local VS Code session</td>
                <td>Marketplace auto-update or manual <code>.vsix</code> install</td>
              </tr>
              <tr>
                <td><strong>Browser Ext &amp; Userscript</strong><br/><span class="muted">CORS Bridge Helper</span></td>
                <td>GitHub Releases (Chromium / Firefox MV3 <code>.zip</code>, <code>.user.js</code>)</td>
                <td><strong>Shared by PL &amp; PT</strong> as a unified browser CORS transport bridge</td>
                <td><span class="badge b-info">Stateless</span><br/>No user data stored</td>
                <td><span class="badge b-ok">CORS Unblocker</span><br/>Relays API/backend calls via extension permissions or <code>GM_xmlhttpRequest</code></td>
                <td>Built specifically for Web / PWA / self-hosted browser sessions</td>
                <td>Runs persistently alongside the browser</td>
                <td>Release download or userscript manager URL updates</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="cors-matrix">
        <h2>CORS &amp; Transport Options</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Transport Mode</th>
                <th>Applicable Form Factors</th>
                <th>Bypasses CORS</th>
                <th>SSE Streaming</th>
                <th>Best For</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Direct Browser Fetch (Default)</strong></td>
                <td>All</td>
                <td><span class="badge b-warn">Depends on API</span></td>
                <td><span class="badge b-ok">Full</span></td>
                <td>CORS-enabled APIs (e.g. official Gemini OpenAI-compatible endpoint) or CORS-configured gateways</td>
              </tr>
              <tr>
                <td><strong>Stateless Proxy Bridge (PT/PL v1)</strong></td>
                <td>Web / PWA / CLI / Docker / Single-File</td>
                <td><span class="badge b-ok">Yes</span></td>
                <td><span class="badge b-ok">Full</span></td>
                <td>Third-party APIs or private LAN endpoints without CORS headers (<code>GET /v1/health</code> + <code>POST /v1/proxy</code>)</td>
              </tr>
              <tr>
                <td><strong>Browser Extension / Userscript Bridge</strong></td>
                <td>Real browsers (Web / PWA / Self-Host)</td>
                <td><span class="badge b-ok">Yes</span></td>
                <td><span class="badge b-ok">Full</span></td>
                <td>Bypassing CORS directly in the browser without running a proxy server</td>
              </tr>
              <tr>
                <td><strong>Tauri / IDE Native HTTP Bridge</strong></td>
                <td>Desktop / Android / iOS / VS Code</td>
                <td><span class="badge b-ok">Yes</span></td>
                <td><span class="badge b-ok">Full</span></td>
                <td>Zero-config native clients connecting to any HTTP/HTTPS endpoint</td>
              </tr>
              <tr>
                <td><strong>Native / Headless Backend</strong></td>
                <td>All</td>
                <td><span class="badge b-warn">Via Backend CORS or Bridge</span></td>
                <td><span class="badge b-ok">Full</span></td>
                <td>Full host capabilities (Git extension installs, server plugins, remote disk storage)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="backend-matrix">
        <h2>Frontend × Backend Compatibility Matrix (Including Headless Backends)</h2>
        <div class="callout">
          <strong>Headless ST / Luker Backends</strong>: Removing frontend static files (<code>public/index.html</code>, <code>public/script.js</code>) while keeping <code>default/</code>, <code>config.yaml</code>, <code>data/</code>, and <code>public/scripts/extensions/third-party/</code> allows the Express backend and all <code>/api/*</code> routes to run normally without serving a UI. Connect <strong>PureLuker</strong> (for Headless Luker) or <strong>PureTavern</strong> (for Headless ST) directly to <code>/api/*</code> for full functionality.
        </div>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>Frontend / Shell</th>
                <th>No Backend (IndexedDB)</th>
                <th>Luker Backend (With UI)</th>
                <th>Headless Luker Backend</th>
                <th>ST Backend (With UI)</th>
                <th>Headless ST Backend</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PureLuker (Web / HTML / App)</strong></td>
                <td><span class="badge b-ok">Full Native</span></td>
                <td><span class="badge b-ok">Full</span> (forwards <code>/api/*</code>)</td>
                <td><span class="badge b-ok">Full</span> (bundles full Luker UI over <code>/api/*</code>)</td>
                <td><span class="badge b-warn">Partial</span> (Luker-only routes 404; prefer PT)</td>
                <td><span class="badge b-warn">Partial</span> (use PureTavern instead)</td>
              </tr>
              <tr>
                <td><strong>PureTavern (Web / HTML / App)</strong></td>
                <td><span class="badge b-ok">Full Native</span> (complete ST UI)</td>
                <td><span class="badge b-warn">Basic</span> (ST <code>/api/*</code> works; no Luker extras)</td>
                <td><span class="badge b-warn">Basic</span> (same as left)</td>
                <td><span class="badge b-ok">Full Native</span> (forwards <code>/api/*</code>)</td>
                <td><span class="badge b-ok">Full Native</span> (bundles full ST UI over <code>/api/*</code>)</td>
              </tr>
              <tr>
                <td><strong>Upstream Luker Full App</strong></td>
                <td><span class="badge b-info">N/A</span> (embeds Node)</td>
                <td><span class="badge b-ok">Full Native</span></td>
                <td><span class="badge b-bad">Cannot Navigate</span> (no UI served)</td>
                <td>WebView loads ST page without Luker bridge</td>
                <td><span class="badge b-bad">Unavailable</span> (no UI served)</td>
              </tr>
              <tr>
                <td><strong>Upstream Luker Lite App</strong></td>
                <td><span class="badge b-bad">Unsupported</span></td>
                <td><span class="badge b-ok">Full Native</span> (WebView shell)</td>
                <td><span class="badge b-bad">Unavailable</span> (Lite bundles no UI)</td>
                <td>Loads ST page without ST-specific hooks</td>
                <td><span class="badge b-bad">Unavailable</span> (Lite bundles no UI)</td>
              </tr>
              <tr>
                <td><strong>Upstream ST Frontend / App</strong></td>
                <td><span class="badge b-info">N/A</span></td>
                <td>Basic <code>/api/*</code>; WebView shell loads Luker UI</td>
                <td>Basic <code>/api/*</code> (no Luker extras)</td>
                <td><span class="badge b-ok">Full Native</span></td>
                <td>Full if UI bundled; unavailable if pure WebView shell</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="singlefile-matrix">
        <h2>Single-File HTML Editions &amp; Protocol Boundaries</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Edition</th>
                <th>Protocol</th>
                <th>IndexedDB</th>
                <th>Service Worker (3rd-Party Ext)</th>
                <th>CORS &amp; Backend Connection</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PL / PT Single-File Lite</strong> (≤ 18 MB)</td>
                <td><code>http(s)://</code> (incl. <code>localhost</code>)</td>
                <td><span class="badge b-ok">Full</span></td>
                <td><span class="badge b-ok">Full</span> (HTTPS or <code>localhost</code>)</td>
                <td>Full (with backend CORS, proxy, or extension bridge)</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Full</strong> (≤ 70 MB)</td>
                <td><code>http(s)://</code> (incl. <code>localhost</code>)</td>
                <td><span class="badge b-ok">Full</span></td>
                <td><span class="badge b-ok">Full</span> (HTTPS or <code>localhost</code>)</td>
                <td>Full, with all offline chunks bundled for air-gapped use</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Lite / Full</strong></td>
                <td><code>file://</code> direct open</td>
                <td><span class="badge b-warn">Restricted</span></td>
                <td><span class="badge b-bad">Unsupported</span></td>
                <td><span class="badge b-bad">Blocked</span> (<code>Origin: null</code> rejected by most CORS backends)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="modes">
        <h2>Three Standard Runtime Modes</h2>
        <div class="grid">
          <div class="card">
            <h4>1. Direct Browser Mode (Default)</h4>
            <p>Stores all data in browser <code>IndexedDB</code> and connects directly to any CORS-enabled OpenAI-compatible API (including official Gemini endpoints).</p>
          </div>
          <div class="card">
            <h4>2. Stateless Proxy Mode (PT/PL v1)</h4>
            <p>Compatible with <code>pure-tavern-generation-proxy</code> / <code>pure-luker-generation-proxy</code> v1 (<code>GET /v1/health</code> + <code>POST /v1/proxy</code>) to bypass CORS and stream SSE.</p>
          </div>
          <div class="card">
            <h4>3. Native / Headless Backend Mode</h4>
            <p>Forwards <code>/api/*</code> to a running SillyTavern, Luker, or Headless backend URL with optional Bearer Token authentication.</p>
          </div>
        </div>
      </section>

      <section id="openai-interop">
        <h2>Standard OpenAI-Compatible / Gemini API Setup</h2>
        <pre>Base URL: https://generativelanguage.googleapis.com/v1beta/openai
API Key : Official Gemini API Key from Google AI Studio / Google Cloud
Model   : gemini-2.5-pro / gemini-2.5-flash</pre>
      </section>

      <section id="fetch-interceptor">
        <h2>Optional: Zero-Modification Browser Extension / Userscript Interception</h2>
        <ol>
          <li>Select <code>Chat Completion → Custom (OpenAI-compatible)</code> in direct browser mode.</li>
          <li>Set <strong>Custom Endpoint URL</strong> to an agreed RFC 2606 placeholder (e.g. <code>https://example-bridge.invalid/v1</code>).</li>
          <li>Wrap <code>globalThis.fetch</code> at <code>document_start</code> (MV3 <code>world: "MAIN"</code>) before <code>pureluker-shim.js</code> initializes.</li>
          <li>Intercept matching <code>POST /v1/chat/completions</code> and <code>GET /v1/models</code> requests and return standard <code>Response</code> / SSE streams.</li>
        </ol>
      </section>

      <section id="mobile-keepalive">
        <h2>Desktop / Mobile &amp; Background Keep-Alive Boundaries</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Platform</th>
                <th>PWA</th>
                <th>Extensions / Userscripts</th>
                <th>Background Keep-Alive Reality</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Desktop Edge / Chrome</strong></td>
                <td>Standalone app window</td>
                <td>Full MV3 &amp; userscript support</td>
                <td>Add origin to the browser sleeping-tabs exclusion list for reliable background runs.</td>
              </tr>
              <tr>
                <td><strong>Android Edge Canary / Firefox</strong></td>
                <td>Add to Home Screen</td>
                <td>Partial extension/script support</td>
                <td>Disabling battery optimization helps, but Chromium may still freeze JS on screen lock.</td>
              </tr>
              <tr>
                <td><strong>Android Chrome / iOS</strong></td>
                <td>PWA supported</td>
                <td>No standard extensions (iOS forces WebKit)</td>
                <td>Background JS suspends within seconds; uninterrupted generation requires a backend or native foreground service.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="unavailable-features">
        <h2>Capability Matrix &amp; Explicit 501 Boundaries</h2>
        <p>Auto-generated from <code>shim/route-manifest.json</code>. Backend-only write routes explicitly return HTTP <code>501</code> with <code>code: "PURELUKER_BACKEND_REQUIRED"</code>.</p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Domain / Route Prefixes</th>
                <th>Pure-Frontend Status</th>
                <th>Implementation / Reason</th>
                <th>Alternative</th>
              </tr>
            </thead>
            <tbody>${capRowsEn}
            </tbody>
          </table>
        </div>
      </section>

      <section id="backend-routes">
        <h2>Backend-Required Upstream Routes (Auto-Scanned)</h2>
        <p>Total <strong>${backendOnlyRoutes.length}</strong> routes require a backend (<strong>${manifest.backendRequiredCount}</strong> explicit <code>501</code>, <strong>${manifest.degradedCount}</strong> degraded). Switch to Native / Headless Backend mode for full coverage:</p>
        ${groupCardsEn}
      </section>

      <section id="verification">
        <h2>Checksums, Provenance &amp; Data Backup</h2>
        <ul>
          <li><strong>SHA-256</strong>: Every release includes <code>SHA256SUMS.txt</code> (verify with <code>sha256sum -c</code>, <code>shasum -a 256 -c</code>, or <code>Get-FileHash</code>).</li>
          <li><strong>SLSA Provenance</strong>: Verify CI build origin via <code>gh attestation verify &lt;file&gt; --repo jiozhaoyue/PureLuker</code>.</li>
          <li><strong>Docker Digest</strong>: Pin production deployments with <code>ghcr.io/jiozhaoyue/pureluker@sha256:&lt;digest&gt;</code>.</li>
          <li><strong>IndexedDB Backup</strong>: Export periodic JSON snapshots from the built-in settings panel before clearing browser site data.</li>
        </ul>
      </section>

      <section id="deployment">
        <h2>Release Tracks &amp; Deployment</h2>
        <ul>
          <li><strong>Stable</strong>: <code>vX.Y.Z</code> tags publish full PL + PT Web, Single-File, Desktop, Mobile, extension assets, and Docker <code>:X.Y.Z</code> / <code>:latest</code>.</li>
          <li><strong>Prerelease</strong>: <code>vX.Y.Z-{alpha,beta,rc}.N</code> tags publish GitHub Prereleases and channel Docker tags without overwriting <code>:latest</code>.</li>
          <li><strong>Dev</strong>: <code>main</code> pushes update GitHub Pages (<code>/</code> &amp; <code>/st/</code>) and Docker <code>:dev</code>.</li>
          <li><strong>Quick Start</strong>: Run <code>./start.sh</code> / <code>Start.bat</code>, <code>docker compose up -d</code> (add <code>--profile proxy</code> for CORS proxy), or deploy to Cloudflare Pages / Vercel / Netlify with output directory <code>dist/web</code>.</li>
        </ul>
      </section>
    </main>
  </div>

  <footer>
    PureLuker &amp; PureTavern (<code>AGPL-3.0-only</code>) · <a href="https://github.com/jiozhaoyue/PureLuker" target="_blank" rel="noopener">GitHub</a> · <a href="https://github.com/funnycups/Luker" target="_blank" rel="noopener">funnycups/Luker</a> · <a href="https://github.com/SillyTavern/SillyTavern" target="_blank" rel="noopener">SillyTavern</a> · <a href="../LICENSE" target="_blank" rel="noopener">LICENSE</a> · <a href="../THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">THIRD_PARTY_NOTICES</a>
  </footer>
</body>
</html>
`;
}

export async function generateDocsSite() {
  const pkg = fs.existsSync(PKG_PATH) ? JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')) : { version: '0.1.0' };
  const ver = pkg.version || '0.1.0';
  const manifest = fs.existsSync(MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
    : { totalRoutes: 0, implementedCount: 0, readonlyEmptyCount: 0, backendRequiredCount: 0, degradedCount: 0, routes: {} };

  const capRows = CAPABILITIES.map(
    (c) => `
          <tr>
            <td><strong>${esc(c.labelZh)}</strong><br/><span class="muted">${esc(c.routePrefixes.slice(0, 4).join(', '))}${c.routePrefixes.length > 4 ? ' …' : ''}</span></td>
            <td>${BADGE_ZH[c.status] ?? BADGE_ZH.degraded}</td>
            <td>${esc(c.detailZh)}</td>
            <td>${esc(c.workaroundZh)}</td>
          </tr>`,
  ).join('\n');

  const capRowsEn = CAPABILITIES.map(
    (c) => `
          <tr>
            <td><strong>${esc(c.labelEn)}</strong><br/><span class="muted">${esc(c.routePrefixes.slice(0, 4).join(', '))}${c.routePrefixes.length > 4 ? ' …' : ''}</span></td>
            <td>${BADGE_EN[c.status] ?? BADGE_EN.degraded}</td>
            <td>${esc(c.detailEn)}</td>
            <td>${esc(c.workaroundEn)}</td>
          </tr>`,
  ).join('\n');

  const backendOnlyRoutes = Object.entries(manifest.routes || {})
    .filter(([, st]) => st === 'backend_required' || st === 'degraded')
    .sort(([a], [b]) => a.localeCompare(b));

  const groupCards = renderRouteGroups(backendOnlyRoutes, '条');
  const groupCardsEn = renderRouteGroups(backendOnlyRoutes, 'routes');

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_CN_PATH, buildHtmlZh({ ver, manifest, capRows, backendOnlyRoutes, groupCards }), 'utf8');
  fs.writeFileSync(OUT_PATH, buildHtmlEn({ ver, manifest, capRowsEn, backendOnlyRoutes, groupCardsEn }), 'utf8');
  console.log(`[generate-docs] Generated bilingual dark docs site v${ver}: ${OUT_PATH} & ${OUT_CN_PATH} (${manifest.implementedCount}/${manifest.totalRoutes} routes).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await generateDocsSite();
}
