import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'shim', 'route-manifest.json');
const PKG_PATH = path.join(ROOT, 'package.json');
const OUT_PATH = path.join(ROOT, 'docs-site', 'index.html');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bi(zh, en, tag = 'span') {
  return `<${tag} data-lang="zh">${zh}</${tag}><${tag} data-lang="en">${en}</${tag}>`;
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

const BADGE_BI = {
  available: `<span class="badge b-ok">${bi('可用', 'Available')}</span>`,
  bridge_or_backend: `<span class="badge b-warn">${bi('需 API / 代理 / 桥', 'API / Proxy / Bridge')}</span>`,
  degraded: `<span class="badge b-warn">${bi('近似降级', 'Degraded')}</span>`,
  backend_required: `<span class="badge b-bad">${bi('需后端 (501)', 'Backend Required (501)')}</span>`,
};

function renderRouteGroups(backendOnlyRoutes) {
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
      return `<div class="route-group"><div class="route-group-head"><strong>${esc(group)}</strong><span class="muted">${items.length} ${bi('条', 'routes')}</span></div><div class="route-list">${sample}${extra}</div></div>`;
    })
    .join('\n');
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
            <td><strong>${bi(esc(c.labelZh), esc(c.labelEn))}</strong><br/><span class="muted">${esc(c.routePrefixes.slice(0, 4).join(', '))}${c.routePrefixes.length > 4 ? ' …' : ''}</span></td>
            <td>${BADGE_BI[c.status] ?? BADGE_BI.degraded}</td>
            <td>${bi(esc(c.detailZh), esc(c.detailEn))}</td>
            <td>${bi(esc(c.workaroundZh), esc(c.workaroundEn))}</td>
          </tr>`,
  ).join('\n');

  const backendOnlyRoutes = Object.entries(manifest.routes || {})
    .filter(([, st]) => st === 'backend_required' || st === 'degraded')
    .sort(([a], [b]) => a.localeCompare(b));

  const groupCards = renderRouteGroups(backendOnlyRoutes);

  const html = `<!DOCTYPE html>
<html lang="en" data-lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PureLuker &amp; PureTavern Docs</title>
  <link rel="icon" type="image/svg+xml" href="../favicon-dark.svg" />
  <script>
    (function () {
      var params = new URLSearchParams(window.location.search);
      var q = params.get('lang');
      var saved = '';
      try { saved = localStorage.getItem('pureluker-docs-lang') || (/^zh/i.test(localStorage.getItem('language') || '') ? 'zh' : (localStorage.getItem('language') ? 'en' : '')); } catch (e) {}
      var nav = (navigator.languages && navigator.languages[0]) || navigator.language || 'en';
      var lang = (q === 'zh' || q === 'en') ? q : ((saved === 'zh' || saved === 'en') ? saved : (/^zh/i.test(nav) ? 'zh' : 'en'));
      document.documentElement.dataset.lang = lang;
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      document.title = lang === 'zh' ? 'PureLuker & PureTavern 文档' : 'PureLuker & PureTavern Docs';
    })();
  </script>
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
      --info: #60A5FA;
      --font-serif: "Crimson Pro", "Noto Serif SC", Georgia, serif;
      --font-sans: "DM Sans", -apple-system, BlinkMacSystemFont, "Noto Sans SC", "PingFang SC", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    html[data-lang="zh"] [data-lang="en"],
    html[data-lang="en"] [data-lang="zh"] { display: none !important; }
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
      max-width: 1320px; margin: 0 auto; padding: 12px 24px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand { display: flex; align-items: center; gap: 10px; color: var(--text); text-decoration: none; font-weight: 700; font-size: 16px; }
    .brand img { width: 24px; height: 24px; }
    .nav-links { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; font-size: 14px; }
    .nav-links a { color: var(--text-2); text-decoration: none; }
    .nav-links a:hover { color: var(--brand); }
    .lang-btn {
      background: var(--bg-mute); color: var(--text); border: 1px solid var(--border);
      border-radius: 6px; padding: 4px 10px; font-size: 12.5px; font-weight: 600;
      cursor: pointer; transition: border-color 0.15s, color 0.15s;
    }
    .lang-btn:hover { border-color: var(--brand); color: var(--brand); }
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
      width: 100%; overflow-x: auto; margin: 14px 0;
      border: 1px solid var(--border); border-radius: 4px; background: var(--bg-soft);
    }
    .table-wrap table { margin: 0; border: none; border-radius: 0; }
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
  </style>
</head>
<body>
  <header>
    <div class="nav">
      <a class="brand" href="../">
        <img src="../favicon-dark.svg" alt="PureLuker" />
        <span>PureLuker Docs · v${esc(ver)}</span>
      </a>
      <nav class="nav-links">
        <a href="#distribution-matrix">${bi('全景矩阵', 'Full Matrix')}</a>
        <a href="#cors-matrix">${bi('跨域方案', 'CORS Guide')}</a>
        <a href="#stateless-gateway-privacy">${bi('网关隐私', 'Gateway Privacy')}</a>
        <a href="#backend-matrix">${bi('前后端与 Headless', 'Backends &amp; Headless')}</a>
        <a href="#modes">${bi('运行模式', 'Modes')}</a>
        <a href="#unavailable-features">${bi('能力清单', 'Capabilities')}</a>
        <a href="#deployment">${bi('部署与校验', 'Deploy &amp; Verify')}</a>
        <a href="../">${bi('返回应用', 'Back to App')}</a>
        <button type="button" class="lang-btn" id="lang-toggle" aria-label="Switch language">${bi('EN', '中文')}</button>
      </nav>
    </div>
  </header>

  <div class="layout">
    <aside>
      <h3>${bi('架构与模式', 'Architecture')}</h3>
      <a href="#overview">${bi('双轨纯胶水定位', 'Dual-Track Overview')}</a>
      <a href="#modes">${bi('三种运行模式', 'Three Runtime Modes')}</a>
      <a href="#openai-interop">${bi('标准 OpenAI 接入', 'OpenAI / Gemini API')}</a>
      <a href="#fetch-interceptor">${bi('外部拦截器时序', 'External Fetch Bridge')}</a>
      <h3>${bi('全景兼容矩阵', 'Compatibility Matrices')}</h3>
      <a href="#distribution-matrix">${bi('载体 × 渠道 × 能力 × 跨域', 'Form Factor × Channel × CORS')}</a>
      <a href="#cors-matrix">${bi('跨域（CORS）方案对照', 'CORS &amp; Transport Options')}</a>
      <a href="#stateless-gateway-privacy">${bi('无状态网关、零留存与 E2EE 边界', 'Stateless Gateway, Zero-Retention &amp; E2EE')}</a>
      <a href="#backend-matrix">${bi('前后端与 Headless 后端', 'Frontend × Backend &amp; Headless')}</a>
      <a href="#singlefile-matrix">${bi('Single-File 协议边界', 'Single-File Protocol Limits')}</a>
      <a href="#mobile-keepalive">${bi('移动端与保活边界', 'Mobile &amp; Keep-Alive')}</a>
      <h3>${bi('路由与能力', 'Routes &amp; Capabilities')}</h3>
      <a href="#unavailable-features">${bi('核心能力矩阵', 'Capability Matrix')}</a>
      <a href="#backend-routes">${bi('需后端路由分组', 'Backend-Required Routes')}</a>
      <h3>${bi('交付与校验', 'Delivery')}</h3>
      <a href="#verification">${bi('Hash 校验与备份', 'Checksums &amp; Backup')}</a>
      <a href="#deployment">${bi('版本轨与部署方式', 'Release Tracks &amp; Deploy')}</a>
    </aside>

    <main>
      <div class="hero" id="overview">
        <h1 class="hero-name">PureLuker &amp; PureTavern</h1>
        <p class="hero-tagline">${bi(
          '面向 <code>funnycups/Luker</code>（<strong>PureLuker / PL</strong>）与 <code>SillyTavern</code>（<strong>PureTavern / PT</strong>）的双路并行、零后端纯前端与多平台薄壳交付方案。完整保留上游原生接口与扩展生态，不发明私有桥接协议，全量产物由 CI 编译与溯源发布。',
          'Dual-track, zero-backend static Web/PWA and multi-platform thin shells for <code>funnycups/Luker</code> (<strong>PureLuker / PL</strong>) and <code>SillyTavern</code> (<strong>PureTavern / PT</strong>). Preserves upstream interfaces and extension compatibility without proprietary bridge protocols, built reproducibly in CI.'
        )}</p>
        <div class="callout">${bi(
          '<strong>浏览器扩展提示</strong>：如需配合第三方浏览器扩展或用户脚本运行，请使用<strong>纯前端 + 真实浏览器</strong>（GitHub Pages / 自托管静态服 / Docker 静态版 / CLI 本地启动）。桌面端与移动端薄壳基于系统 WebView，无法安装 Chrome / Edge 浏览器扩展。',
          '<strong>Browser Extensions Notice</strong>: To use third-party browser extensions or userscripts, run the <strong>pure frontend inside a real browser</strong> (GitHub Pages, self-hosted static server, Docker, or CLI). Desktop and mobile thin shells use system WebViews and cannot load Chrome/Edge extensions.'
        )}</div>
        <div class="stats">
          <div class="stat"><div class="num">${manifest.totalRoutes}</div><div class="lbl">${bi('上游扫描路由总数', 'Scanned Upstream Routes')}</div></div>
          <div class="stat"><div class="num">${manifest.implementedCount}</div><div class="lbl">${bi('已真实前端化路由', 'In-Browser Routes')}</div></div>
          <div class="stat warn"><div class="num">${manifest.readonlyEmptyCount}</div><div class="lbl">${bi('只读安全空探测', 'Read-Only Safe Probes')}</div></div>
          <div class="stat bad"><div class="num">${manifest.backendRequiredCount}</div><div class="lbl">${bi('明确需后端 (501)', 'Backend Required (501)')}</div></div>
          <div class="stat warn"><div class="num">${manifest.degradedCount}</div><div class="lbl">${bi('待前端化 / 降级', 'Degraded / Pending')}</div></div>
        </div>
      </div>

      <section id="distribution-matrix">
        <h2>${bi('载体形态 × 分发渠道 × 能力 × 跨域（CORS）全景二维矩阵', 'Form Factor × Distribution Channel × Capabilities × CORS Matrix')}</h2>
        <p>${bi(
          '下表汇总 PureLuker（PL）与 PureTavern（PT）在全部载体形态与社区分发渠道下的交付物、存储持久化、跨域能力、扩展支持与离线/保活边界。',
          'Full overview of PureLuker (PL) and PureTavern (PT) deliverables across form factors, distribution channels, persistence, CORS bypass, extensions, offline support, and update verification.'
        )}</p>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>${bi('载体形态', 'Form Factor')}</th>
                <th>${bi('分发渠道', 'Distribution Channels')}</th>
                <th>${bi('PL / PT 双轨交付', 'PL / PT Deliverables')}</th>
                <th>${bi('持久化 &amp; SW', 'Storage &amp; SW')}</th>
                <th>${bi('跨域（CORS）能力', 'CORS Capability')}</th>
                <th>${bi('ST 扩展 &amp; 浏览器扩展', 'ST &amp; Browser Extensions')}</th>
                <th>${bi('离线与保活边界', 'Offline &amp; Keep-Alive')}</th>
                <th>${bi('校验与更新', 'Verification &amp; Updates')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>${bi('在线 Web / PWA', 'Hosted Web / PWA')}</strong></td>
                <td>GitHub Pages, Vercel, Netlify, Cloudflare Pages</td>
                <td>${bi('同域双路径：<code>/</code>（PL）与 <code>/st/</code>（PT），独立 IndexedDB 共存', 'Dual paths on one origin: <code>/</code> (PL) &amp; <code>/st/</code> (PT) with isolated IndexedDB')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>IndexedDB + HTTPS SW</td>
                <td><span class="badge b-warn">${bi('受浏览器限制', 'Browser-Bound')}</span><br/>${bi('直连需目标放行 CORS，否则走代理桥或扩展桥', 'Direct requires CORS; otherwise use proxy or extension bridge')}</td>
                <td>${bi('ST 扩展完整；<strong>真实浏览器完整支持 MV3 扩展与油猴</strong>', 'Full ST extensions; <strong>full MV3 &amp; userscript support in real browsers</strong>')}</td>
                <td>${bi('PWA 缓存可离线启动；桌面关睡眠标签可驻留，移动端切后台易挂起', 'PWA offline cache; desktop stays alive without tab sleep; mobile suspends in background')}</td>
                <td>${bi('随托管平台自动更新；可查 <code>build-meta.json</code>', 'Auto-updated on deploy; inspect <code>build-meta.json</code>')}</td>
              </tr>
              <tr>
                <td><strong>${bi('静态 Web 压缩包', 'Static Web Bundle')}</strong><br/><span class="muted">${bi('自托管 / 局域网', 'Self-Host / LAN')}</span></td>
                <td>GitHub Releases (<code>*-web.zip</code>), Scoop Bucket</td>
                <td><code>PureLuker-&lt;ver&gt;-web.zip</code><br/><code>PureTavern-&lt;ver&gt;-web.zip</code></td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('HTTPS 或 <code>localhost</code> 下完整支持', 'Full over HTTPS or <code>localhost</code>')}</td>
                <td><span class="badge b-warn">${bi('受浏览器限制', 'Browser-Bound')}</span><br/>${bi('与反代/后端同源部署时可直接零 CORS 转发', 'Zero CORS when reverse-proxied same-origin with backend')}</td>
                <td>${bi('ST 扩展完整；真实浏览器完整支持浏览器扩展与脚本', 'Full ST extensions; full browser extension &amp; userscript support')}</td>
                <td>${bi('局域网/本机完全离线可用；保活边界同浏览器', 'Fully offline on LAN/localhost; same keep-alive as browser')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; Scoop <code>checkver</code></td>
              </tr>
              <tr>
                <td><strong>${bi('CLI 一键启动', 'CLI Launcher')}</strong><br/><span class="muted">Node.js</span></td>
                <td>npm (<code>@jiozhaoyue/pureluker</code>), ${bi('Clone 源码', 'Source Clone')} (<code>start.sh</code> / <code>Start.bat</code>)</td>
                <td><code>npx @jiozhaoyue/pureluker</code><br/>${bi('源码支持 <code>--target=luker|sillytavern</code>', 'Source supports <code>--target=luker|sillytavern</code>')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('本机 <code>localhost</code> 完整支持', 'Full on <code>localhost</code>')}</td>
                <td><span class="badge b-ok">${bi('内置可选代理', 'Built-In Proxy')}</span><br/>${bi('一键附带本地无状态 CORS 代理并透传 SSE', 'Optional local stateless CORS proxy with SSE streaming')}</td>
                <td>${bi('ST 扩展完整；调用系统浏览器，完整支持浏览器扩展', 'Full ST extensions; opens in system browser with full extension support')}</td>
                <td>${bi('本机完全离线可用；桌面浏览器保活友好', 'Fully offline locally; desktop browser keep-alive friendly')}</td>
                <td>npm <code>--provenance</code>; <code>UpdateAndStart</code></td>
              </tr>
              <tr>
                <td><strong>${bi('Docker 静态镜像', 'Docker Static Image')}</strong></td>
                <td>GHCR (<code>ghcr.io/jiozhaoyue/pureluker</code>), Docker Compose</td>
                <td>${bi('单镜像多架构（<code>amd64</code> / <code>arm64</code>）同时挂载 <code>/</code>（PL）与 <code>/st/</code>（PT）', 'Multi-arch (<code>amd64</code> / <code>arm64</code>) serving both <code>/</code> (PL) and <code>/st/</code> (PT)')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('经 <code>http(s)://</code> 完整支持', 'Full over <code>http(s)://</code>')}</td>
                <td><span class="badge b-ok">${bi('Compose 内置代理', 'Compose Proxy')}</span><br/><code>--profile proxy</code> ${bi('同步拉起无状态 CORS 代理', 'starts co-located stateless CORS proxy')}</td>
                <td>${bi('ST 扩展完整；真实浏览器访问，完整支持浏览器扩展', 'Full ST extensions; accessed in real browser with full extension support')}</td>
                <td>${bi('服务器/NAS 局域网完全离线可用；保活边界同浏览器', 'Fully offline on LAN/NAS; same keep-alive as browser')}</td>
                <td>OCI Digest; <code>:latest</code> / <code>:rc</code> / <code>:dev</code></td>
              </tr>
              <tr>
                <td><strong>Single-File HTML</strong><br/><span class="muted">Lite / Full</span></td>
                <td>GitHub Releases (<code>*-singlefile-{lite,full}.html</code>)</td>
                <td>${bi('PL / PT 均提供 <strong>Lite</strong>（≤ 18 MB）与 <strong>Full</strong>（全量离线，≤ 70 MB）', 'Both PL &amp; PT ship <strong>Lite</strong> (≤ 18 MB) and <strong>Full</strong> (air-gap offline, ≤ 70 MB)')}</td>
                <td><span class="badge b-warn">${bi('依协议', 'Protocol-Bound')}</span><br/>${bi('<code>http(s)://</code> 完整；<code>file://</code> 受限且无 SW', 'Full on <code>http(s)://</code>; restricted on <code>file://</code> (no SW)')}</td>
                <td><span class="badge b-bad">${bi('file:// 受阻', 'Blocked on file://')}</span><br/>${bi('<code>http(s)://</code> 同 Web；<code>file://</code> 为 <code>Origin: null</code>', '<code>http(s)://</code> same as Web; <code>file://</code> sends <code>Origin: null</code>')}</td>
                <td>${bi('<code>http(s)://</code> 完整；<code>file://</code> 无 SW 拦截，扩展加载受限', 'Full on <code>http(s)://</code>; limited on <code>file://</code> without SW')}</td>
                <td>${bi('<strong>Full 版面向严格气隙离线归档</strong>，单文件零外部依赖', '<strong>Full edition targets strict air-gapped archiving</strong>')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA</td>
              </tr>
              <tr>
                <td><strong>${bi('Desktop 客户端', 'Desktop App')}</strong><br/><span class="muted">Linux / macOS / Windows × 6</span></td>
                <td>GitHub Releases (<code>.AppImage/.deb/.rpm/.dmg/.exe/.msi</code>), AUR, Homebrew Cask, WinGet</td>
                <td>${bi('独立包名与 <code>identifier</code>（<code>pureluker</code> / <code>puretavern</code>），<strong>支持同机并存</strong>', 'Distinct app names &amp; identifiers (<code>pureluker</code> / <code>puretavern</code>), <strong>side-by-side installable</strong>')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('WebView 独立持久化存储', 'Dedicated WebView persistence')}</td>
                <td><span class="badge b-ok">${bi('原生破 CORS', 'Native Bypass')}</span><br/>${bi('内置 Tauri 2 Rust HTTP 桥直连任意接口与 SSE', 'Tauri 2 Rust HTTP bridge bypasses CORS with SSE streaming')}</td>
                <td>${bi('ST 扩展完整；<strong>WebView 无法安装 Chrome/Edge 浏览器扩展</strong>', 'Full ST extensions; <strong>system WebView cannot install browser extensions</strong>')}</td>
                <td>${bi('离线启动可用；独立桌面进程不易被浏览器休眠冻结', 'Offline-ready; native desktop process avoids browser tab sleep')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; AUR / Brew / WinGet</td>
              </tr>
              <tr>
                <td><strong>${bi('Android 客户端', 'Android App')}</strong><br/><span class="muted">Tauri APK</span></td>
                <td>GitHub Releases (<code>*-android-arm64.apk</code>), Obtainium</td>
                <td>${bi('独立包名 <code>pureluker</code> / <code>puretavern</code>，<strong>支持同机并存</strong>', 'Distinct package IDs <code>pureluker</code> / <code>puretavern</code>, <strong>co-installable</strong>')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('应用私有目录持久化', 'Private app storage')}</td>
                <td><span class="badge b-ok">${bi('原生破 CORS', 'Native Bypass')}</span><br/>${bi('内置 Tauri 2 Rust HTTP 桥直破 CORS', 'Tauri 2 Rust HTTP bridge bypasses CORS natively')}</td>
                <td>${bi('ST 扩展完整；WebView 无法加载第三方浏览器扩展', 'Full ST extensions; WebView does not support browser extensions')}</td>
                <td>${bi('离线启动可用；长时间锁屏/切后台仍受系统省电策略限制', 'Offline-ready; background execution subject to Android battery policies')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA; Obtainium</td>
              </tr>
              <tr>
                <td><strong>${bi('iOS 客户端', 'iOS App')}</strong><br/><span class="muted">${bi('未签名 IPA', 'Unsigned IPA')}</span></td>
                <td>GitHub Releases (<code>*-ios-unsigned.ipa</code>), AltStore / SideStore</td>
                <td>${bi('独立 Bundle ID，PL 与 PT <strong>支持同机并存</strong>', 'Distinct Bundle IDs, <strong>co-installable</strong>')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('应用沙箱持久化存储', 'App sandbox storage')}</td>
                <td><span class="badge b-ok">${bi('原生破 CORS', 'Native Bypass')}</span><br/>${bi('内置 Tauri 2 Rust HTTP 桥直破 CORS', 'Tauri 2 Rust HTTP bridge bypasses CORS natively')}</td>
                <td>${bi('ST 扩展完整；iOS 强制 WKWebView，无浏览器扩展', 'Full ST extensions; iOS enforces WKWebView (no browser extensions)')}</td>
                <td>${bi('离线启动可用；切后台数秒至数十秒后系统挂起', 'Offline-ready; iOS suspends background tasks after seconds')}</td>
                <td>AltStore / SideStore; <code>SHA256SUMS.txt</code></td>
              </tr>
              <tr>
                <td><strong>${bi('HarmonyOS 客户端', 'HarmonyOS App')}</strong></td>
                <td>GitHub Releases (${bi('鸿蒙打包件 / 源码归档', 'HarmonyOS package / staged source')})</td>
                <td>${bi('独立薄壳，支持挂载 PL 与 PT 路径', 'Thin shell supporting PL &amp; PT targets')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('应用沙箱存储', 'App sandbox storage')}</td>
                <td><span class="badge b-info">${bi('桥接 / 直连', 'Bridge / Direct')}</span><br/>${bi('依薄壳桥接策略转发或直连允许 CORS 的目标', 'Uses shell bridge or CORS-enabled endpoints')}</td>
                <td>${bi('ST 扩展完整；WebView 无法加载浏览器扩展', 'Full ST extensions; WebView does not support browser extensions')}</td>
                <td>${bi('离线静态资源可用；后台策略受系统管控', 'Offline static assets; OS-managed background lifecycle')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA</td>
              </tr>
              <tr>
                <td><strong>${bi('VS Code 扩展', 'VS Code Extension')}</strong><br/><span class="muted">.vsix</span></td>
                <td>GitHub Releases (<code>*.vsix</code>), Open VSX, VS Code Marketplace</td>
                <td>${bi('内置 WebView 面板，PL / PT 共用跨端桥与目标切换', 'Embedded WebView panel shared by PL &amp; PT')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('IDE 宿主持久化存储', 'IDE host storage')}</td>
                <td><span class="badge b-ok">${bi('宿主层破 CORS', 'Host Bypass')}</span><br/>${bi('由扩展宿主 Node.js 转发，不受浏览器 CORS 限制', 'Forwarded via extension host Node.js layer, bypassing CORS')}</td>
                <td>${bi('ST 扩展完整；不支持浏览器插件', 'Full ST extensions; no browser extensions')}</td>
                <td>${bi('随 IDE 本地离线启动与驻留', 'Offline-ready inside local VS Code session')}</td>
                <td>Open VSX / Marketplace / <code>.vsix</code></td>
              </tr>
              <tr>
                <td><strong>${bi('浏览器扩展 &amp; 油猴', 'Browser Ext &amp; Userscript')}</strong><br/><span class="muted">${bi('跨域桥辅助件', 'CORS Bridge Helper')}</span></td>
                <td>GitHub Releases (Chromium / Firefox MV3 <code>.zip</code>, <code>.user.js</code>)</td>
                <td>${bi('<strong>PL 与 PT 通用</strong>，为网页端提供统一跨域传输桥', '<strong>Shared by PL &amp; PT</strong> as a unified browser CORS transport bridge')}</td>
                <td><span class="badge b-info">${bi('无状态桥', 'Stateless')}</span><br/>${bi('不存储业务数据', 'No user data stored')}</td>
                <td><span class="badge b-ok">${bi('CORS 破壁者', 'CORS Unblocker')}</span><br/>${bi('以扩展权限 / <code>GM_xmlhttpRequest</code> 代理目标请求', 'Relays API/backend calls via extension permissions or <code>GM_xmlhttpRequest</code>')}</td>
                <td>${bi('专为真实浏览器 Web / PWA / 自托管版服务，与页面零耦合', 'Built specifically for Web / PWA / self-hosted browser sessions')}</td>
                <td>${bi('跟随浏览器常驻运行', 'Runs persistently alongside the browser')}</td>
                <td>GitHub Releases / Userscript URL</td>
              </tr>
              <tr>
                <td><strong>${bi('Discourse Mini App', 'Discourse Mini App')}</strong><br/><span class="muted"><code>app.zip</code></span></td>
                <td>GitHub Releases (<code>pureluker-mapp-*.zip</code> / <code>puretavern-mapp-*.zip</code>, ${bi('含滚动 <code>dev</code> 预发布', 'including rolling <code>dev</code> prerelease')})</td>
                <td>${bi('双轨独立打包（PL / PT），纯胶水零自写业务层', 'Dual-track separate zips (PL / PT), pure-glue zero business code')}</td>
                <td><span class="badge b-ok">${bi('完整', 'Full')}</span><br/>${bi('浏览器 IndexedDB 独立持久化', 'Browser IndexedDB persistence')}</td>
                <td><span class="badge b-ok">${bi('无状态网关破 CORS', 'Stateless Gateway')}</span><br/>${bi('默认对接无状态 Cloudflare Worker 网关（零后端暴露 / 零留存），支持自建替换', 'Pre-wired to stateless Cloudflare Worker gateway (zero-disclosure / zero-retention), self-hostable')}</td>
                <td>${bi('内置 ST 扩展完整；iframe 沙箱内不可直接安装 Chrome/Edge 扩展', 'Full ST extensions; browser extensions unavailable inside iframe sandbox')}</td>
                <td>${bi('离线静态资源包随宿主下发；后台受宿主页面生命周期管理', 'Offline static bundle served by host; lifecycle follows host page')}</td>
                <td><code>SHA256SUMS.txt</code> + SLSA</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="cors-matrix">
        <h2>${bi('跨域（CORS）方案与传输路径对照', 'CORS &amp; Transport Options')}</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${bi('传输方案', 'Transport Mode')}</th>
                <th>${bi('适用载体', 'Applicable Form Factors')}</th>
                <th>${bi('突破 CORS', 'Bypasses CORS')}</th>
                <th>${bi('SSE 流式透传', 'SSE Streaming')}</th>
                <th>${bi('适用场景', 'Best For')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>${bi('纯前端直连（默认）', 'Direct Browser Fetch (Default)')}</strong></td>
                <td>${bi('全载体', 'All')}</td>
                <td><span class="badge b-warn">${bi('依赖目标放行', 'Depends on API')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('直连官方支持 CORS 的模型 API（如官方 Gemini OpenAI 兼容端点）或已配 CORS 的网关', 'CORS-enabled APIs (e.g. official Gemini OpenAI-compatible endpoint) or CORS-configured gateways')}</td>
              </tr>
              <tr>
                <td><strong>${bi('无状态代理桥（PT/PL v1）', 'Stateless Proxy Bridge (PT/PL v1)')}</strong></td>
                <td>Web / PWA / CLI / Docker / Single-File</td>
                <td><span class="badge b-ok">${bi('是', 'Yes')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('访问未放行 CORS 的第三方 API 或私有内网模型服务（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>）', 'Third-party APIs or private LAN endpoints without CORS headers (<code>GET /v1/health</code> + <code>POST /v1/proxy</code>)')}</td>
              </tr>
              <tr>
                <td><strong>${bi('浏览器扩展 / 油猴跨域桥', 'Browser Extension / Userscript Bridge')}</strong></td>
                <td>${bi('真实浏览器（Web / PWA / 自托管）', 'Real browsers (Web / PWA / Self-Host)')}</td>
                <td><span class="badge b-ok">${bi('是', 'Yes')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('无需额外部署代理服务器，在浏览器内通过 MV3 扩展或 <code>GM_xmlhttpRequest</code> 绕过 CORS', 'Bypassing CORS directly in the browser without running a proxy server')}</td>
              </tr>
              <tr>
                <td><strong>${bi('Tauri / IDE 原生 HTTP 桥', 'Tauri / IDE Native HTTP Bridge')}</strong></td>
                <td>Desktop / Android / iOS / VS Code</td>
                <td><span class="badge b-ok">${bi('是', 'Yes')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('客户端开箱即用，由 Rust / Node 原生层直发请求，零代理配置', 'Zero-config native clients connecting to any HTTP/HTTPS endpoint')}</td>
              </tr>
              <tr>
                <td><strong>${bi('原生 / Headless 后端转发', 'Native / Headless Backend')}</strong></td>
                <td>${bi('全载体', 'All')}</td>
                <td><span class="badge b-warn">${bi('后端放行或配合桥', 'Via Backend CORS or Bridge')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('复用完整宿主机能力（Git 扩展安装、服务器端插件、远程磁盘持久存储）', 'Full host capabilities (Git extension installs, server plugins, remote disk storage)')}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="stateless-gateway-privacy">
        <h2>${bi('无状态 Cloudflare Worker 网关：零后端暴露、零留存与 E2EE 隐私边界', 'Stateless Cloudflare Worker Gateway: Zero-Disclosure, Zero-Retention &amp; E2EE Boundaries')}</h2>
        <div class="callout">${bi('<strong>核心承诺</strong>：<code>proxy/cloudflare-worker/</code> 是纯内存流式中转网关，<strong>零存储绑定（无 KV / D1 / R2 / Durable Objects / Queues / Cache API）</strong>、<strong>零观测日志（<code>observability.enabled = false</code>、<code>logpush = false</code>）</strong>、<strong>零后端指纹暴露</strong>（<code>GET /v1/health</code> 恒返 <code>204</code> 空体，所有 4xx/5xx 均返空体，仅放行 <code>content-type</code> 与 <code>retry-after</code> 两个上游响应头）。', '<strong>Core Guarantees</strong>: <code>proxy/cloudflare-worker/</code> is a pure in-memory streaming relay with <strong>zero storage bindings (no KV, D1, R2, Durable Objects, Queues, or Cache API)</strong>, <strong>zero logging (<code>observability.enabled = false</code>, <code>logpush = false</code>)</strong>, and <strong>zero backend disclosure</strong> (<code>GET /v1/health</code> always returns <code>204</code> empty body; all 4xx/5xx errors return empty bodies; only <code>content-type</code> and <code>retry-after</code> response headers are forwarded).')}</div>
        <div class="table-wrap"><table><thead><tr><th>${bi('安全与隐私维度', 'Security &amp; Privacy Dimension')}</th><th>${bi('硬性实现机制', 'Enforced Mechanism')}</th><th>${bi('边界说明', 'Honest Boundary')}</th></tr></thead><tbody>
          <tr><td><strong>${bi('零后端信息暴露', 'Zero Backend Disclosure')}</strong></td><td>${bi('拒绝非 <code>https://</code> 上游与内网/环回地址；剥离 <code>cf-*</code> / <code>x-forwarded-*</code> / <code>origin</code> / <code>referer</code> / <code>cookie</code>；错误响应与健康检查全部空体', 'HTTPS-only public upstream enforcement; strips <code>cf-*</code>, <code>x-forwarded-*</code>, <code>origin</code>, <code>referer</code>, and <code>cookie</code>; empty bodies on health and all errors')}</td><td>${bi('防 SSRF、防上游 <code>Server</code>/<code>X-Powered-By</code> 指纹与调用者 IP 泄漏', 'Prevents SSRF, upstream server-header fingerprinting, and caller IP leakage')}</td></tr>
          <tr><td><strong>${bi('零数据留存（纯流式中转）', 'Zero Data Retention (Streaming Relay)')}</strong></td><td>${bi('请求与 SSE 响应流经边缘内存即弃；无任何持久化存储或日志落盘；单请求上限 10 MiB / 120 s', 'Request and SSE streams pass through volatile edge memory only; zero persistent storage or logs; 10 MiB / 120 s hard cap')}</td><td>${bi('任何人使用均不保存对话内容、API Key 或目标地址', 'No chat content, API keys, or target URLs are ever stored for any user')}</td></tr>
          <tr><td><strong>${bi('TLS 与端到端加密（E2EE）物理边界', 'TLS vs. End-to-End Encryption (E2EE) Boundary')}</strong></td><td>${bi('浏览器 ↔ Worker 与 Worker ↔ 上游全程 HTTPS/TLS；如需连中转节点也无法看到明文，请用纯前端直连、浏览器扩展桥、Tauri 原生壳或自建私有 Worker', 'HTTPS/TLS on both Browser ↔ Worker and Worker ↔ Upstream hops; for true zero-intermediary E2EE, use Direct CORS, Browser Extension Bridge, Tauri native shell, or self-host the Worker')}</td><td>${bi('第三方 LLM API（OpenAI/Gemini 等）要求标准 HTTPS JSON，代理转发时必须在边缘解密 TLS 后重新加密转发，因此公共中转无法对标准第三方 API 做真 E2EE', 'Standard third-party LLM APIs require plain HTTPS JSON, so any HTTP relay must terminate TLS at the edge; true E2EE requires eliminating third-party relays')}</td></tr>
          <tr><td><strong>${bi('公共中转与一键自建', 'Public Relay &amp; Self-Hosting')}</strong></td><td>${bi('公共默认端点：<code>https://pureluker-mapp-gateway.jiozhaoyue.workers.dev</code>；自建仅需在 <code>proxy/cloudflare-worker/</code> 执行 <code>npx wrangler deploy</code>', 'Public relay: <code>https://pureluker-mapp-gateway.jiozhaoyue.workers.dev</code>; self-host in one command via <code>npx wrangler deploy</code> inside <code>proxy/cloudflare-worker/</code>')}</td><td>${bi('支持通过 <code>ALLOWED_ORIGINS</code> 锁定私有来源域名', 'Supports origin allowlisting via <code>ALLOWED_ORIGINS</code> for private deployments')}</td></tr>
        </tbody></table></div>
      </section>

      <section id="backend-matrix">
        <h2>${bi('前后端跨接兼容矩阵（含 Headless ST / Luker 后端）', 'Frontend × Backend Compatibility Matrix (Including Headless Backends)')}</h2>
        <div class="callout">${bi(
          '<strong>关于 Headless（无前端静态文件）后端</strong>：若移除 Luker / SillyTavern 后端中的 <code>public/index.html</code>、<code>public/script.js</code> 等前端静态文件，仅保留 <code>default/</code>、<code>config.yaml</code>、<code>data/</code> 与 <code>public/scripts/extensions/third-party/</code>，Node.js Express 进程与全部 <code>/api/*</code> 路由仍可正常运行。此时由 <strong>PureLuker（对接 Headless Luker）</strong> 或 <strong>PureTavern（对接 Headless ST）</strong> 挂载其 <code>/api/*</code> 即可满血运行。',
          '<strong>Headless ST / Luker Backends</strong>: Removing frontend static files (<code>public/index.html</code>, <code>public/script.js</code>) while keeping <code>default/</code>, <code>config.yaml</code>, <code>data/</code>, and <code>public/scripts/extensions/third-party/</code> allows Express and all <code>/api/*</code> routes to run normally without serving a UI. Connect <strong>PureLuker</strong> (for Headless Luker) or <strong>PureTavern</strong> (for Headless ST) directly to <code>/api/*</code> for full functionality.'
        )}</div>
        <div class="table-wrap">
          <table class="matrix-wide">
            <thead>
              <tr>
                <th>${bi('前端 / 壳体', 'Frontend / Shell')}</th>
                <th>${bi('无后端（纯前端 IndexedDB）', 'No Backend (IndexedDB)')}</th>
                <th>${bi('带前端的 Luker 后端', 'Luker Backend (With UI)')}</th>
                <th>${bi('Headless Luker 后端', 'Headless Luker Backend')}</th>
                <th>${bi('带前端的 ST 后端', 'ST Backend (With UI)')}</th>
                <th>${bi('Headless ST 后端', 'Headless ST Backend')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PureLuker (Web / HTML / App)</strong></td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span></td>
                <td><span class="badge b-ok">${bi('满血', 'Full')}</span> (${bi('转发', 'forwards')} <code>/api/*</code>)</td>
                <td><span class="badge b-ok">${bi('满血', 'Full')}</span> (${bi('自带完整 Luker 前端挂载', 'bundles full Luker UI over')} <code>/api/*</code>)</td>
                <td><span class="badge b-warn">${bi('部分兼容', 'Partial')}</span> (${bi('Luker 独有路由 404，建议改用 PT', 'Luker-only routes 404; prefer PT')})</td>
                <td><span class="badge b-warn">${bi('部分兼容', 'Partial')}</span> (${bi('应改用 PureTavern', 'use PureTavern instead')})</td>
              </tr>
              <tr>
                <td><strong>PureTavern (Web / HTML / App)</strong></td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span></td>
                <td><span class="badge b-warn">${bi('基础兼容', 'Basic')}</span> (ST <code>/api/*</code>)</td>
                <td><span class="badge b-warn">${bi('基础兼容', 'Basic')}</span> (ST <code>/api/*</code>)</td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span> (${bi('转发', 'forwards')} <code>/api/*</code>)</td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span> (${bi('自带完整 ST 前端挂载', 'bundles full ST UI over')} <code>/api/*</code>)</td>
              </tr>
              <tr>
                <td><strong>${bi('原版 Luker Full App', 'Upstream Luker Full App')}</strong></td>
                <td><span class="badge b-info">${bi('不适用', 'N/A')}</span></td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span></td>
                <td><span class="badge b-bad">${bi('不可直连导航', 'Cannot Navigate')}</span></td>
                <td>${bi('WebView 可开 ST 页，无 Luker 桥', 'WebView loads ST page without Luker bridge')}</td>
                <td><span class="badge b-bad">${bi('不可用', 'Unavailable')}</span></td>
              </tr>
              <tr>
                <td><strong>${bi('原版 Luker Lite App', 'Upstream Luker Lite App')}</strong></td>
                <td><span class="badge b-bad">${bi('不支持', 'Unsupported')}</span></td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span></td>
                <td><span class="badge b-bad">${bi('不可用', 'Unavailable')}</span> (${bi('不自带前端', 'bundles no UI')})</td>
                <td>${bi('可开 ST 原生页，无 ST 专属适配', 'Loads ST page without ST-specific hooks')}</td>
                <td><span class="badge b-bad">${bi('不可用', 'Unavailable')}</span> (${bi('不自带前端', 'bundles no UI')})</td>
              </tr>
              <tr>
                <td><strong>${bi('ST 原生前端 / ST App', 'Upstream ST Frontend / App')}</strong></td>
                <td><span class="badge b-info">${bi('不适用', 'N/A')}</span></td>
                <td>${bi('基础 <code>/api/*</code>；WebView 壳可加载 Luker 页', 'Basic <code>/api/*</code>; WebView shell loads Luker UI')}</td>
                <td>${bi('基础 <code>/api/*</code>（无 Luker 独有功能）', 'Basic <code>/api/*</code> (no Luker extras)')}</td>
                <td><span class="badge b-ok">${bi('原生满血', 'Full Native')}</span></td>
                <td>${bi('自带 ST 前端则满血；纯 WebView 壳不可用', 'Full if UI bundled; unavailable if pure WebView shell')}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="singlefile-matrix">
        <h2>${bi('Single-File HTML 版本划分与打开协议边界', 'Single-File HTML Editions &amp; Protocol Boundaries')}</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${bi('HTML 形态', 'Edition')}</th>
                <th>${bi('打开协议', 'Protocol')}</th>
                <th>IndexedDB</th>
                <th>Service Worker</th>
                <th>${bi('跨域（CORS）与连接后端', 'CORS &amp; Backend Connection')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>PL / PT Single-File Lite</strong> (≤ 18 MB)</td>
                <td><code>http(s)://</code> / <code>localhost</code></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('完整支持（需目标放行 CORS 或配代理/扩展桥）', 'Full (with backend CORS, proxy, or extension bridge)')}</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Full</strong> (≤ 70 MB)</td>
                <td><code>http(s)://</code> / <code>localhost</code></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td><span class="badge b-ok">${bi('完整支持', 'Full')}</span></td>
                <td>${bi('完整支持，自带全量离线 chunk，面向气隙离线归档', 'Full, with all offline chunks bundled for air-gapped use')}</td>
              </tr>
              <tr>
                <td><strong>PL / PT Single-File Lite / Full</strong></td>
                <td><code>file://</code></td>
                <td><span class="badge b-warn">${bi('受限', 'Restricted')}</span></td>
                <td><span class="badge b-bad">${bi('不支持', 'Unsupported')}</span></td>
                <td><span class="badge b-bad">${bi('受阻', 'Blocked')}</span> (<code>Origin: null</code>)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="modes">
        <h2>${bi('三种标准运行模式', 'Three Standard Runtime Modes')}</h2>
        <div class="grid">
          <div class="card">
            <h4>${bi('1. 纯前端直连（默认）', '1. Direct Browser Mode (Default)')}</h4>
            <p>${bi('全部数据保存在浏览器 <code>IndexedDB</code>，直连任意支持 CORS 的标准 API（含官方 Gemini 接口）。', 'Stores all data in browser <code>IndexedDB</code> and connects directly to any CORS-enabled OpenAI-compatible API (including official Gemini endpoints).')}</p>
          </div>
          <div class="card">
            <h4>${bi('2. 远程 / 本地代理（PT/PL v1）', '2. Stateless Proxy Mode (PT/PL v1)')}</h4>
            <p>${bi('兼容 <code>pure-tavern-generation-proxy</code> 与 <code>pure-luker-generation-proxy</code> v1 协议（<code>GET /v1/health</code> + <code>POST /v1/proxy</code>），用于绕过 CORS 并透传 SSE。', 'Compatible with <code>pure-tavern-generation-proxy</code> / <code>pure-luker-generation-proxy</code> v1 (<code>GET /v1/health</code> + <code>POST /v1/proxy</code>) to bypass CORS and stream SSE.')}</p>
          </div>
          <div class="card">
            <h4>${bi('3. 原生 / Headless 后端直连', '3. Native / Headless Backend Mode')}</h4>
            <p>${bi('填入运行中的 SillyTavern / Luker / Headless 后端 URL 与可选 Bearer Token，将 <code>/api/*</code> 直接转发至目标后端。', 'Forwards <code>/api/*</code> to a running SillyTavern, Luker, or Headless backend URL with optional Bearer Token authentication.')}</p>
          </div>
        </div>
      </section>

      <section id="openai-interop">
        <h2>${bi('标准 OpenAI 兼容 / 官方 Gemini API 接入', 'Standard OpenAI-Compatible / Gemini API Setup')}</h2>
        <pre>Base URL: https://generativelanguage.googleapis.com/v1beta/openai
API Key : Official Gemini API Key (Google AI Studio / Google Cloud)
Model   : gemini-2.5-pro / gemini-2.5-flash</pre>
      </section>

      <section id="fetch-interceptor">
        <h2>${bi('可选：外部浏览器扩展 / 脚本如何零改动对接', 'Optional: Zero-Modification Browser Extension / Userscript Interception')}</h2>
        <ol>
          <li>${bi('在原生 API 连接面板选择 <code>Chat Completion → Custom (OpenAI-compatible)</code>，传输模式保持「纯前端直连」。', 'Select <code>Chat Completion → Custom (OpenAI-compatible)</code> in direct browser mode.')}</li>
          <li>${bi('<strong>Custom Endpoint URL</strong> 填写约定 HTTPS 占位地址（如 <code>https://example-bridge.invalid/v1</code>，RFC 2606 保留域）。', 'Set <strong>Custom Endpoint URL</strong> to an agreed RFC 2606 placeholder (e.g. <code>https://example-bridge.invalid/v1</code>).')}</li>
          <li>${bi('外部脚本在 <code>document_start</code>（MV3 <code>world: "MAIN"</code>）抢先包裹 <code>globalThis.fetch</code>。', 'Wrap <code>globalThis.fetch</code> at <code>document_start</code> (MV3 <code>world: "MAIN"</code>) before <code>pureluker-shim.js</code> initializes.')}</li>
          <li>${bi('命中约定地址的 <code>POST /v1/chat/completions</code> 与 <code>GET /v1/models</code> 时返回标准 <code>Response</code> / SSE 流，其余请求原样透传。', 'Intercept matching <code>POST /v1/chat/completions</code> and <code>GET /v1/models</code> requests and return standard <code>Response</code> / SSE streams.')}</li>
        </ol>
      </section>

      <section id="mobile-keepalive">
        <h2>${bi('桌面 / 移动端与后台保活物理边界', 'Desktop / Mobile &amp; Background Keep-Alive Boundaries')}</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${bi('平台', 'Platform')}</th>
                <th>PWA</th>
                <th>${bi('扩展 / 脚本能力', 'Extensions / Userscripts')}</th>
                <th>${bi('后台保活现实边界', 'Background Keep-Alive Reality')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Desktop Edge / Chrome</strong></td>
                <td>${bi('独立应用窗口', 'Standalone app window')}</td>
                <td>${bi('完整支持 MV3 扩展与用户脚本', 'Full MV3 &amp; userscript support')}</td>
                <td>${bi('加入浏览器「从不置于睡眠状态」排除列表后可长期后台驻留。', 'Add origin to the browser sleeping-tabs exclusion list for reliable background runs.')}</td>
              </tr>
              <tr>
                <td><strong>Android Edge Canary / Firefox</strong></td>
                <td>${bi('添加到主屏幕', 'Add to Home Screen')}</td>
                <td>${bi('部分支持扩展或脚本', 'Partial extension/script support')}</td>
                <td>${bi('关闭电池优化可降低回收概率，但锁屏后仍可能冻结后台 JS。', 'Disabling battery optimization helps, but Chromium may still freeze JS on screen lock.')}</td>
              </tr>
              <tr>
                <td><strong>Android Chrome / iOS</strong></td>
                <td>${bi('支持 PWA', 'PWA supported')}</td>
                <td>${bi('不支持标准扩展（iOS 强制 WebKit）', 'No standard extensions (iOS forces WebKit)')}</td>
                <td>${bi('切后台数秒至数十秒即挂起网页 JS，严格不断流需依赖后端或原生前台服务。', 'Background JS suspends within seconds; uninterrupted generation requires a backend or native foreground service.')}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="unavailable-features">
        <h2>${bi('核心能力域与明确不可用清单', 'Capability Matrix &amp; Explicit 501 Boundaries')}</h2>
        <p>${bi('由 <code>scripts/generate-docs.mjs</code> 读取 <code>shim/route-manifest.json</code> 自动生成。写操作遇后端依赖路由一律返回 HTTP <code>501</code> 与 <code>code: "PURELUKER_BACKEND_REQUIRED"</code>。', 'Auto-generated from <code>shim/route-manifest.json</code>. Backend-only write routes explicitly return HTTP <code>501</code> with <code>code: "PURELUKER_BACKEND_REQUIRED"</code>.')}</p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${bi('功能域 / 代表前缀', 'Domain / Route Prefixes')}</th>
                <th>${bi('纯前端状态', 'Pure-Frontend Status')}</th>
                <th>${bi('当前实现 / 原因', 'Implementation / Reason')}</th>
                <th>${bi('替代方案', 'Alternative')}</th>
              </tr>
            </thead>
            <tbody>${capRows}
            </tbody>
          </table>
        </div>
      </section>

      <section id="backend-routes">
        <h2>${bi('未还原 / 需后端的上游路由分组（自动扫描）', 'Backend-Required Upstream Routes (Auto-Scanned)')}</h2>
        <p>${bi(
          `当前共 <strong>${backendOnlyRoutes.length}</strong> 条上游路由需后端支持（含 <strong>${manifest.backendRequiredCount}</strong> 条明确 <code>501</code> 需后端与 <strong>${manifest.degradedCount}</strong> 条待评估/降级）。切换「原生 / Headless 后端直连」即可完整使用：`,
          `Total <strong>${backendOnlyRoutes.length}</strong> routes require a backend (<strong>${manifest.backendRequiredCount}</strong> explicit <code>501</code>, <strong>${manifest.degradedCount}</strong> degraded). Switch to Native / Headless Backend mode for full coverage:`
        )}</p>
        ${groupCards}
      </section>

      <section id="verification">
        <h2>${bi('二进制校验、Hash 清单与数据备份', 'Checksums, Provenance &amp; Data Backup')}</h2>
        <ul>
          <li><strong>SHA-256</strong>: ${bi('每次 Release 附带 <code>SHA256SUMS.txt</code>（<code>sha256sum -c</code> / <code>shasum -a 256 -c</code> / <code>Get-FileHash</code>）。', 'Every release includes <code>SHA256SUMS.txt</code> (verify via <code>sha256sum -c</code>, <code>shasum -a 256 -c</code>, or <code>Get-FileHash</code>).')}</li>
          <li><strong>SLSA Provenance</strong>: <code>gh attestation verify &lt;file&gt; --repo jiozhaoyue/PureLuker</code></li>
          <li><strong>Docker Digest</strong>: <code>ghcr.io/jiozhaoyue/pureluker@sha256:&lt;digest&gt;</code></li>
          <li><strong>IndexedDB Backup</strong>: ${bi('清理浏览器站点数据前请在内置设置面板导出 JSON 快照。', 'Export periodic JSON snapshots from the built-in settings panel before clearing browser site data.')}</li>
        </ul>
      </section>

      <section id="deployment">
        <h2>${bi('三轨版本、一键启动与部署方式', 'Release Tracks &amp; Deployment')}</h2>
        <ul>
          <li><strong>${bi('正式版（Stable）', 'Stable')}</strong>: ${bi('<code>vX.Y.Z</code> Tag，产出 PL + PT 全套产物与 Docker <code>:X.Y.Z</code> / <code>:latest</code>。', '<code>vX.Y.Z</code> tags publish full PL + PT assets and Docker <code>:X.Y.Z</code> / <code>:latest</code>.')}</li>
          <li><strong>${bi('预览版（Prerelease）', 'Prerelease')}</strong>: ${bi('<code>vX.Y.Z-{alpha,beta,rc}.N</code> Tag，不覆盖 <code>:latest</code>。', '<code>vX.Y.Z-{alpha,beta,rc}.N</code> tags publish prereleases without overwriting <code>:latest</code>.')}</li>
          <li><strong>${bi('开发版（Dev）', 'Dev')}</strong>: ${bi('<code>main</code> 分支持续更新 GitHub Pages（<code>/</code> 与 <code>/st/</code>）及 Docker <code>:dev</code>。', '<code>main</code> pushes update GitHub Pages (<code>/</code> &amp; <code>/st/</code>) and Docker <code>:dev</code>.')}</li>
          <li><strong>${bi('快速启动', 'Quick Start')}</strong>: <code>./start.sh</code> / <code>Start.bat</code> · <code>docker compose --profile proxy up -d</code> · <code>npx @jiozhaoyue/pureluker</code></li>
          <li><strong>${bi('在线镜像与文档入口', 'Live Mirrors &amp; Docs')}</strong>: <a href="https://jiozhaoyue.github.io/PureLuker/" target="_blank" rel="noopener">GitHub Pages</a> · <a href="https://pureluker.pages.dev/" target="_blank" rel="noopener">Cloudflare Pages</a> · <a href="https://pureluker.vercel.app/" target="_blank" rel="noopener">Vercel</a> · <a href="https://pureluker-mirror.netlify.app/" target="_blank" rel="noopener">Netlify</a>（${bi('文档路径均为 <code>/docs/</code>', 'all serve docs at <code>/docs/</code>')}）</li>
        </ul>
      </section>
    </main>
  </div>

  <footer>
    PureLuker &amp; PureTavern (<code>AGPL-3.0-only</code>) · <a href="https://github.com/jiozhaoyue/PureLuker" target="_blank" rel="noopener">GitHub</a> · <a href="https://github.com/funnycups/Luker" target="_blank" rel="noopener">funnycups/Luker</a> · <a href="https://github.com/SillyTavern/SillyTavern" target="_blank" rel="noopener">SillyTavern</a> · <a href="../LICENSE" target="_blank" rel="noopener">LICENSE</a> · <a href="../THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">THIRD_PARTY_NOTICES</a>
  </footer>

  <script>
    (function () {
      var btn = document.getElementById('lang-toggle');
      if (!btn) return;
      btn.addEventListener('click', function () {
        var next = document.documentElement.dataset.lang === 'zh' ? 'en' : 'zh';
        document.documentElement.dataset.lang = next;
        document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
        document.title = next === 'zh' ? 'PureLuker & PureTavern 文档' : 'PureLuker & PureTavern Docs';
        try { localStorage.setItem('pureluker-docs-lang', next); localStorage.setItem('language', next === 'zh' ? 'zh-CN' : 'en'); } catch (e) {}
        var url = new URL(window.location.href);
        url.searchParams.set('lang', next);
        history.replaceState(null, '', url.toString());
      });
    })();
  </script>
</body>
</html>
`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, html, 'utf8');
  console.log(`[generate-docs] Generated single-entry i18n dark docs site v${ver}: ${OUT_PATH} (${manifest.implementedCount}/${manifest.totalRoutes} routes).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await generateDocsSite();
}
