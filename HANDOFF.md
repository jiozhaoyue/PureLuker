# PureLuker 交接文档（HANDOFF）

- **日期**：2026-12-25
- **版本**：`0.0.1`（单滚动 prerelease，代码仓零 `dist/`、零 `.upstream/`）
- **在线入口**：
  - Web/PWA：https://jiozhaoyue.github.io/PureLuker/
  - Docs（Luker Editorial Manuscript 深色风）：https://jiozhaoyue.github.io/PureLuker/docs/
  - Release：https://github.com/jiozhaoyue/PureLuker/releases/tag/0.0.1
  - Docker：`ghcr.io/jiozhaoyue/pureluker:0.0.1`（`:latest`）

---

## 一、已完成基线

1. **完全独立与零私有协议**
   - 彻底移除外部桥接仓耦合及 `__PURELUKER_BRIDGE__` 私有全局变量；删除 `src/shim/bridge-client.ts`，由 [generation-client.ts](src/shim/generation-client.ts) 承担纯标准 OpenAI-compatible 请求。
   - 仅保留 3 种标准运行模式：`frontend`（IndexedDB + 标准 OpenAI API CORS 直连）、`remote`（PT/PL v1 远程代理）、`native`（直连运行中的 ST / Luker / 兼容后端）。
2. **契约去假绿与单真源自动文档**
   - [scan-contracts.mjs](scripts/scan-contracts.mjs) 改为通过 `esbuild` 实测 `createVirtualApp().routes`，当前 [route-manifest.json](shim/route-manifest.json) 精确统计：
     - 上游总路由：`504`
     - 已真实前端化：`151`
     - 只读安全空探测：`6`（含启动期 `POST` `/api/users/announcements/me/list`、`/api/users/whats-new`）
     - 明确需后端（HTTP `501`）：`220`
     - 待前端化 / 降级：`127`
   - [generate-docs.mjs](scripts/generate-docs.mjs) 单真源自动生成 [docs-site/index.html](docs-site/index.html)，已写入标准 `fetch` 拦截接入流程（`document_start`、`world: "MAIN"`、HTTPS 占位 URL）与三端保活物理边界。
3. **全量 i18n 动态品牌替换与 CI 自动化**
   - [build.mjs](scripts/build.mjs) 递归替换全部 16 个上游 `locales/*.json` 展示文案中的 `Luker` → `PureLuker`（实测 `270` 处，URL 与对象键完整保留）。
   - [sync-upstream.yml](.github/workflows/sync-upstream.yml) 已修复 PR 权限阻塞（验证全绿后直接提交推送 `upstream.lock.json` 与契约/文档至 `main`）。
   - [Dockerfile](Dockerfile) 已升级为 `node:22-alpine` 并跳过镜像内重复 Chromium E2E（前置 `build-and-verify` 已跑通）。
   - [deploy.yml](.github/workflows/deploy.yml) 三大任务（`build-and-verify`、`deploy-pages`、`docker-ghcr`）已在 `bdc38b9` 验证全绿。
4. **本地记忆层与规则真源**
   - `PureLuker` 已初始化 `mini-trellis@0.4.7`（npm 缺 `mini-trellis-core@0.4.8`），决策已落盘 [.trellis/workspace/jiozhaoyue/journal-1.md](.trellis/workspace/jiozhaoyue/journal-1.md)。
   - 全局真源 `~/.local/share/chezmoi` 已提交推送 `d0640e52ecc97747c5606eda9debd5902b878279`（`L0-37` 双向回流、`L0-40` 门禁/钩子只读自查，`just sync && just check` 14/14 全绿）。

---

## 二、未完成项（重点：尚未还原的上游 Luker 能力）

### 1. 127 条 `degraded` 路由（未逐条还原或仍为降级/兜底）
- 需逐项核查并分类：哪些可继续 100% 搬进 `IndexedDB` / Web API，哪些应升级为 `backend_required (501)`。
- 重点待核查域：
  - `/api/backends/*`（非 `chat-completions/generate` 的 `text-completions`、`kobold`、`status`、`jobs/*`、`multimodal-models/*` 等共 23 条）
  - `/api/skills/*`（仅实现了列表与 `bundled-manifest`，尚未还原单技能文件读写/搜索/重命名/移动/嵌入打包等完整文件树接口）
  - `/api/vector/*` 的 `rerank` / `models` / `test`
  - `/api/openai/*`、`/api/openrouter/*`、`/api/google/*`、`/api/novelai/*`、`/api/azure/*`、`/api/anthropic/*` 等各家上游直连辅助接口
  - `/api/avatars/*`、`/api/assets/*`、`/api/moving-ui/*`、`/api/data-maid/*`、`/api/trash/*`、`/api/sprites/*`、`/api/thumbnails/*`

### 2. 已实现路由的“语义保真度”尚未逐项对齐 Luker 原生
- **角色卡 PNG chunk 编解码**：当前 `/api/characters/import` 与 `/api/characters/export` 仅处理 JSON 对象，尚未还原 PNG `tEXt`/`chara` chunk 的纯前端二进制读写。
- **聊天完整元数据与导入导出**：`/api/chats/export/ticket`、`/api/chats/group/merge|split` 目前仅为占位返回，未做真实 JSONL 下载与合并/拆分逻辑。
- **Settings / Presets 细粒度契约**：`/api/presets/restore|restore-default|envelope|extension` 与 `/api/secrets/rotate` 尚未与上游字段逐一核对。
- **Tokenizer 精确分词**：`/api/tokenizers/*` 仍采用 `length / 3.5` 近似估算（`approximate: true`），可按需懒加载 WASM 分词器还原精确计数。
- **内置插件端到端交互未逐一实测**：`memory-graph`、`orchestrator`、`workbench`、`card-app`、`quick-reply`、`regex`、`vectors` 虽已补齐底座 IndexedDB 表与状态路由，但尚未在浏览器中逐个做真实业务交互验收。

### 3. 220 条 `backend_required (501)` 路由（纯静态架构物理边界）
- `/api/ai/vfs/bash`、`/api/ai/ws-bridge`、`/api/ai/page/action`
- `/api/extensions/*`（服务端 `git` 扩展安装/更新/切分支）与 `/api/plugins/*`（Node.js 服务端插件）
- `/api/users/*`（多租户鉴权/账号管理，除启动期只读 `announcements/me/list`、`whats-new` 已放空）
- `/api/sync/*` 与 `/api/backups/*`（服务端磁盘/S3 同步与自动备份）
- `/api/sd/*`、`/api/images/*`、`/api/image-metadata/*`、`/api/tts/*`、`/api/stt/*`、`/api/speech/*`、`/api/translate/*`、`/api/horde/*`、`/api/search/*`、`/api/files/*`

> 上述 501 项如要完整使用，需切换为 **原生后端直连（ST / Luker）** 模式；其中 `sync`（WebDAV/S3/Gist）与 `data-maid`（IndexedDB 巡检）后续可评估部分前端化。

### 4. 运行态与跨端实测待办
- [ ] **线上站点真机/无头全视口巡检**：对 `https://jiozhaoyue.github.io/PureLuker/` 与 `/docs/` 做真实 DOM、深色视觉与 16 种语言包抽检（目前仅跑了本地模拟子路径 E2E）。
- [ ] **三种模式真实联调**：实测官方 Gemini API CORS 直连、`PT/PL v1` 代理 SSE 流式透传、外部运行中 ST / Luker 后端的 `native` 模式转发与跨域头处理。
- [ ] **外部 `document_start` `fetch` 拦截实测**：如使用独立扩展/脚本对接 `https://bridge.local/v1`，需验证 `/v1/chat/completions` 流式 SSE、`/v1/models` 刷新及 `AbortSignal` 停止生成全链路。
- [ ] **移动端 Edge / Chrome PWA 验收**：验证添加到主屏幕、响应式布局与移动端 IndexedDB 持久化稳定性。
- [ ] **清理与收口检查**：确认无遗留临时分支；每次新增前端化路由后执行 `node scripts/scan-contracts.mjs --update && npm run verify`。

---

## 三、交接状态核查

- **活跃后台任务**：无
- **活跃子代理**：无
- **仓内清洁度**：`dist/` 与 `.upstream/` 均未被 Git 追踪，全仓零私有桥接协议残留。
