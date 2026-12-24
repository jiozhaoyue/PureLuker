# PureLuker

纯前端、无后端静态部署版 [funnycups/Luker](https://github.com/funnycups/Luker)（AGPL-3.0）。

- **在线入口**：<https://jiozhaoyue.github.io/PureLuker/>
- **唯一产物**：`dist/web/` 纯静态 Web / PWA（可直接托管于 GitHub Pages、Cloudflare Pages、Vercel、Netlify 或任意静态文件服务器，支持任意子路径零 404 部署）
- **数据存储**：角色卡、聊天记录、世界书、预设、主题与设置全部通过 `idb` 持久保存在浏览器 IndexedDB
- **AI Studio 免 API Key 桥接**：搭配 [AIStudioBridge](https://github.com/jiozhaoyue/AIStudioBridge)（浏览器独立标签页跨标签通信，不再使用 iframe 覆盖 AI Studio 界面）

## 架构说明

```text
PureLuker (独立浏览器标签页 / PWA)
  ├── Upstream Luker 前端 + esbuild 打包的 vendor bundles (lib.core / lib.optional / codemirror)
  ├── pureluker-shim.js (TypeScript + Hono 虚拟路由 + idb IndexedDB + 子路径自适应 + 虚拟 WebSocket)
  └── 可选：检测 window.__AISTUDIO_BRIDGE__，直连已打开的 Google AI Studio 标签页
```

## 本地构建与全链路验收

```bash
npm ci
npm run fetch-upstream
(cd .upstream && npm ci --omit=dev --ignore-scripts)
npm run verify
```

`npm run verify` 会依次执行：
1. `tsc --noEmit` 强类型检查
2. `scripts/scan-contracts.mjs` 上游路由契约扫描
3. `scripts/build.mjs` 上游 vendor 打包、子路径改写、PWA/图标与 `pureluker-shim.js` 编译
4. `vitest run` 路由与产物契约单元测试
5. `scripts/e2e-verify.mjs` 无头 Chromium 子路径（`/PureLuker/`）真机启动验收（0 个 HTTP >= 400、0 个未捕获异常、0 个 console.error、`#preloader` 正常消失且主聊天界面渲染完成）
