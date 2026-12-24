# PureLuker 交接文档（HANDOFF）

- **日期**：2026-12-25
- **版本**：`0.0.1`（三轨 SemVer 发布规则见 [RELEASING.md](./RELEASING.md)，代码仓零 `dist/`、零 `.upstream/`）
- **在线入口**：
  - PureLuker（Web/PWA）：https://jiozhaoyue.github.io/PureLuker/
  - PureTavern（SillyTavern 自动化矩阵）：https://jiozhaoyue.github.io/PureLuker/st/
  - Docs（Luker Editorial Manuscript 深色风）：https://jiozhaoyue.github.io/PureLuker/docs/
  - 通用寄生单文件：`https://jiozhaoyue.github.io/PureLuker/pure-shim.js`
  - Docker：`ghcr.io/jiozhaoyue/pureluker:dev` / `:latest`

## 一、已完成基线（双端 0 degraded）

1. **完全独立与零私有协议**
   - 仅保留 4 种标准运行形态：`frontend`（IndexedDB + 标准 OpenAI-compatible CORS 直连，全量透传温度/top_p/top_k/min_p/惩罚项/stop/seed/tools/response_format/reasoning_effort）、`remote`（PT/PL v1 远程代理）、`native`（直连运行中的 ST / Luker 后端）、`host`（同源寄生旁路，零拦截放行）。
2. **双目标契约全对齐（0 条 `degraded`）**
   - **Luker**（[shim/route-manifest.json](./shim/route-manifest.json)）：`504` 总路由 → **`216` 已真实前端化 / `6` 只读空探测 / `282` 明确需后端（HTTP `501`） / `0` degraded**。
   - **SillyTavern**（[shim/route-manifest.sillytavern.json](./shim/route-manifest.sillytavern.json)）：`339` 总路由 → **`119` 已真实前端化 / `1` 只读空探测 / `219` 明确需后端（HTTP `501`） / `0` degraded**。
3. **语义保真度与浏览器极限能力全还原**
   - **角色卡 PNG `tEXt`（`chara`/`ccv3`）二进制编解码**：[src/shim/png-card.ts](./src/shim/png-card.ts) 纯 TypeScript 零依赖实现，已接入 `/api/characters/import` 与 `/api/characters/export`（支持 `format: 'png'`）。
   - **聊天真实 JSONL 导出与群聊合并/拆分**：实现 `/api/chats/export`、`/api/chats/export/ticket`、`/api/chats/export/download/:ticket`、`/api/chats/group/merge|split|info|delete` 与 SillyTavern 别名（`/api/characters/rename`、`/api/chats/rename`、`/api/themes/delete`）。
   - **内置 Agent 与插件底座**：`just-bash/browser` 懒加载虚拟 Bash 分块（自动跟随 `document.currentScript.src`）、`memory-graph` 本地余弦向量库、`skills` 打包/解包/导入、媒体清理（`/api/media/*`）、瞬时会话关闭、内置文档与诊断导出（`/api/debug/export`）、CJK+Latin 分词可逆编码器。
   - **寄生切换与快照/同源同步 UI**：[src/shim/host-sync.ts](./src/shim/host-sync.ts) 已接入 [src/shim/transport-ui.ts](./src/shim/transport-ui.ts)，支持一键导出/导入快照 JSON、同源拉取/回灌与宿主/纯前端切换。
4. **多端交付与自动化 CI**
   - 双目标 `[luker, sillytavern]` CI 矩阵（`tsc --noEmit`、`scan-contracts`、构建、`vitest` 23/23、无头 Chromium 子路径 E2E）、Pages 自动部署（`/`、`/st/`、`/docs/`、`pure-shim.js`）、Tauri 2 桌面与 Android APK 发布流、clone 一键启动脚本与 Docker 双模。

## 二、物理边界（HTTP `501`，需切换 `native` / `host` 模式）

- 多标签页服务端 WebSocket 监听（`/api/ai/ws-bridge`）
- 服务端 `git` 扩展安装/更新/切分支与 Node.js 服务端插件（`/api/extensions/*`、`/api/plugins/*`）
- 服务端多租户鉴权、磁盘同步与定时备份（`/api/users/*`、`/api/sync/*`、`/api/backups/*`）
- 无 CORS 第三方网页抓取/搜索爬虫代理、Node.js V8 堆采样、非 OpenAI 服务端代理与本地媒体二进制（SD/TTS/STT/Horde/Kobold/NovelAI/Azure/Coqui/Rerank）
- Tauri 桌面版与 Android APK 的 WebView 无法安装 Chrome 扩展（如需配合 AIStudioBridge，必须在纯前端 + 真实浏览器运行）
