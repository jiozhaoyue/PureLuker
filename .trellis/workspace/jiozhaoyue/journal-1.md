# Journal — jiozhaoyue

## 2026-12-24 — PureLuker 独立纯胶水架构定型（0.0.1）

### 关键架构决策
1. **彻底独立与零私有协议**：清除本仓全部 `AIStudioBridge` / `ASB` 与 `__PURELUKER_BRIDGE__` 私有协议代码，删除 `src/shim/bridge-client.ts`，仅保留 Luker/ST 原生标准接口（`src/shim/generation-client.ts`）。
2. **纯胶水仓、零 `dist/` 入库**：仅保留 TS shim、构建脚本、黑白矢量图标与 CI 配置；不提交 `.upstream/` 或 `dist/`，产物仅经 CI 发布至 GitHub Pages、唯一滚动 `0.0.1` prerelease 与 `ghcr.io` Docker 镜像。
3. **三种标准传输模式**：
   - `frontend`：IndexedDB + 标准 OpenAI 兼容 `/v1/chat/completions` CORS 直连（主推官方 Gemini API）
   - `remote`：兼容 PureTavern 的 `PT/PL v1` 远程代理（`GET /v1/health`, `POST /v1/proxy`）
   - `native`：直连外部运行中的 SillyTavern / Luker / 兼容后端
4. **消除 `scan-contracts` 假绿**：直接用 `esbuild` 加载 `createVirtualApp().routes` 与上游 504 条路由精确对账（`151 implemented / 6 readonly_empty / 220 backend_required (501) / 127 degraded`）。
5. **内置插件底座尽量前端化**：新增 `state` / `chat_state` / `char_state` / `preset_state` / `vfs` / `turns` / `vectors`（余弦检索）及 `RFC 6902` JSON Patch，支撑记忆图、Card App、Workbench 文本 VFS 与本地向量库；`/api/ai/vfs/bash` 等强后端路由明确返回 `501`。
6. **全量 i18n 动态品牌替换 + Luker 风格 Docs 自动生成**：
   - 构建时递归替换 16 种 `locales/*.json` 中的品牌展示词 `Luker` → `PureLuker`（保留 URL 与对象键）。
   - `scripts/generate-docs.mjs` 直接从单真源生成 Editorial Manuscript 深色风格 `docs-site/index.html`（对齐上游 Luker VitePress 配色 `#1A1A1E` / `#2DD4BF` / `#FBBF24`）。

### 验收结果
- `npm run verify` 全绿：`tsc --noEmit`、`scan-contracts`、`build`（270 处 i18n 品牌词替换）、`vitest` 10/10、Chromium 子路径 E2E 零 404 / 零异常 / 零 console.error。
- 全仓 `aistudio|asb` 零残留；`git ls-files dist .upstream` 为空。
- 备注：`mini-trellis@0.4.8` 因上游 npm 缺 `mini-trellis-core@0.4.8` 安装失败，实际使用完整匹配版 `0.4.7`。
