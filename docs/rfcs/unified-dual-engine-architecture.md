---
title: RFC：PureLuker 统一双核宿主架构、唯一注入点与全形态边界
status: Implemented
created: 2026-12-28
scope: Architecture / Distribution / Host Contract / CLI / Docs Governance
---

# RFC：PureLuker 统一双核宿主架构、唯一注入点与全形态边界

- **状态**：`Implemented`（已完成全量构建、门禁与实测验收）
- **适用范围**：`PureLuker` 统一构建层、Web/PWA、Tauri 桌面与移动端、浏览器扩展完整版、Single-File HTML、CLI / Docker 与文档一致性门禁

---

## 1. 背景与产品边界

### 1.1 现有痛点
当前仓库以并行双轨方式同时维护 `dist/web`（Luker，挂载 `/`）与 `dist/sillytavern`（PureTavern，挂载 `/st/`），带来四类结构性冗余：
1. **双倍静态与分发体积**：两套产物合计 **75.21 MB**（`dist/web` 42.94 MB + `dist/sillytavern` 32.27 MB），其中大量完全相同的字体、库文件与分词器被重复打包和缓存。
2. **双倍发行矩阵**：CI 工作流、桌面/移动安装包、Docker/CLI、Obtainium/AltStore 与包管理器清单均被迫并行维护两套。
3. **宿主 UI 散落注入**：`transport-ui`、更新中心、浮层与设置页分散挂载在多处上游 DOM 节点，上游一调整布局即易断裂，且难以同时兼容 Luker 与 SillyTavern。
4. **形态职责漂移**：旧版油猴脚本（`.user.js`）与轻量空壳扩展存在半路注入与定位模糊问题，容易与独立 CORS 桥接项目职责重叠。

### 1.2 仓库职责边界（零越界原则）
- **`PureLuker` 的唯一职责**：**纯前端多引擎宿主壳（Luker ↔ SillyTavern）+ 接任意后端（浏览器本地 VFS 后端 / 任意远端 ST 或 Luker 后端 / 原生薄壳后端）**。
- **跨站 CORS 桥接由独立项目 `Tavern-CORS-Bridge`（TCB）负责**：`PureLuker` 不自建第二个 CORS 桥接伴侣扩展或 CORS 油猴脚本，仅通过中立传输接口消费外部代理或 TCB。
- **废除油猴脚本分发线（`.user.js`）**：不再往原版 ST/Luker 网页半路强插 `pure-shim.js`。连接原版后端统一由 `PureLuker` 自身形态（Web/PWA、扩展完整版、Tauri App、CLI）主动发起。

---

## 2. 为什么采用「共享底座 + 差异 Manifest」，而非运行时 DOM 叠层

### 2.1 实测资产对比
对 `.upstream/public`（Luker）与 `.upstream-sillytavern/public`（SillyTavern）及构建产物做逐文件哈希比对：

| 资产分类 | 实测规模 | 归属方式 |
| :--- | :--- | :--- |
| `public/` 完全相同文件（368 个） | 15.91 MB（`webfonts` 9.25 MB、`scripts` 3.16 MB、`lib` 2.51 MB、`img` 0.76 MB） | 合并进唯一 `common/` |
| `tiktoken.browser.js`（完全相同） | 5.47 MB | 合并进唯一 `common/` |
| `pureluker-shim.js` + 宿主设置页 | ~0.14 MB | 统一为单份运行时可读 `activeEngine` |
| **公共底座合计（Common）** | **~21.5 MB（只存 1 份）** | 全引擎共享 |
| SillyTavern 相对底座全部增量 | 差异前端 9.29 MB + `backend.js` 2.11 MB + `overlay.json` 2.28 MB = **13.7 MB（gzip 后 < 3.5 MB）** | 归入 `engines/sillytavern/` |
| Luker 相对底座差异与独有资产 | 210 个同名重写 + 851 个独有文件 + `backend.js` 3.70 MB + `overlay.json` 2.60 MB | 归入 `engines/luker/` |

**关键结论**：
1. **双后端必然对应双前端**：Luker 的 `index.html`、`script.js`（17 KB 模块化入口 vs ST 508 KB 单体）、`lib.js`（0.8 KB vs 1.86 MB）及 210 个核心前端文件已与 ST 分叉，不能在活页面 DOM 上热贴叠层。
2. **增量合并成本极低**：废除并行双轨（75.21 MB）改出唯一 `dist/unified/`（~56 MB），打包进唯一 App / 扩展压缩后**仅增加 ~3.5 MB**，即可彻底消灭 `PureTavern` 并行发布线。

### 2.2 业界成熟工程对标
- **RetroArch（单壳 + 多 Core）**：外壳、设置中心、存档目录唯一；运行时切换 Core，核心间共享存档、隔离核心配置。
- **VS Code（Workbench + Host 切换）**：绝不在活页面内混跑两套 DOM，而是壳层统一、核心按需装载、配置分层。
- **Element / Mastodon / PWA 多版本切换**：通过 Service Worker 路由表切换 + 整页软重载保证全局变量、事件监听器与样式零残留。

---

## 3. 统一产物结构与热切换协议

### 3.1 统一输出目录（`dist/unified/`）

```text
dist/unified/
├── common/                     # 21.5 MB 公共资产（只存 1 份）
├── pureluker-shim.js           # 统一薄壳（运行时读取 activeEngine，不再编译期硬编码 targetId）
├── pureluker-settings.html/js  # 统一宿主设置页
├── sw.js                       # Web/PWA 叠层路由 Service Worker
└── engines/
    ├── luker/
    │   ├── manifest.json       # 虚拟路径 -> common/... 或 engines/luker/files/... 精确映射表
    │   ├── backend.js
    │   ├── overlay.json
    │   └── files/              # 仅 Luker 差异与独有前端文件（含 index.html / login.html）
    └── sillytavern/
        ├── manifest.json       # 虚拟路径 -> common/... 或 engines/sillytavern/files/... 精确映射表
        ├── backend.js
        ├── overlay.json
        └── files/              # 仅 ST 差异与独有前端文件（含 index.html / login.html）
```

**为何使用构建期精确 `manifest.json` 而非运行时 404 回退？**
- 每次请求 O(1) 查表直达真实文件，零 404 探测开销；
- 天然隔离双引擎独有文件（ST 不会误读 Luker 脚本，Luker 不会串入 ST 的旧 `toastr`/`memory` 扩展），无需维护黑名单。

### 3.2 App 端热切换（Tauri 桌面 / Android / iOS）
- 安装包直接内置 `dist/unified/`。
- `src-tauri/src/shell_server.rs` 启动时将两份 `manifest.json` 读入内存 `HashMap`，维护原子状态 `active_engine: RwLock<EngineId>` 并持久化至宿主配置。
- **切换时序（全程 < 300 ms，无需重启进程）**：
  1. 中止当前进行中的流式生成请求；
  2. 调用 `await backend.flush()` 将内存 VFS 脏页强制刷入 IndexedDB；
  3. 写入当前引擎配置槽快照（见第 4 节）；
  4. 调用 `desktop_shell_switch_engine(target)`（LAN 局域网访问走 `POST /__pureluker_engine`）；
  5. Rust 原子翻转 `active_engine` 并落盘；
  6. WebView 执行 `window.location.replace('/')` 软重载，新引擎原地接管。

### 3.3 Web / PWA 热切换与无 SW 兜底
- **首屏零额外流量**：默认以 `luker` 启动，Service Worker 仅预缓存 `common/` + `engines/luker/`，不强行下载 ST。
- **有 Service Worker（HTTPS / `localhost`）**：
  1. 用户点击切换 ST → 按需下载并预热 `engines/sillytavern/` 核心包（gzip ~3.5 MB，带进度条），保证切换后离线可用；
  2. 执行安全收口（停流 → `flush` → 引擎配置槽快照）；
  3. 将 `activeEngine` 写入 IndexedDB（供 SW 唤醒即读）与 `localStorage`；
  4. 向 SW 发送 `SWITCH_ENGINE` 消息并等待 `ACK`；
  5. 执行 `window.location.replace('/')`，URL 始终保持在 `/`，IndexedDB、Vault 与代理设置原地保留。
- **无 Service Worker 兜底（HTTP 局域网 IP / 隐私模式）**：
  - 静态服务（Nginx / Pages / CLI）在同源下暴露 `/__engine/luker/` 与 `/__engine/sillytavern/`；检测到无 `serviceWorker.controller` 时自动跳转至对应同源前缀路径启动，IndexedDB 依然同源共享。

---

## 4. 数据层互通与防写脏机制

实测 Luker 在浏览器 `fs` 模式下采用 `FsEngine`，直接读写 `/app/data/<user>/` 目录树（`chats/`、`characters/`、`worlds/`、`presets/`、`User Avatars/`、`backups/`），与 SillyTavern 目录结构同源。

因此采用 **「单一 VFS/IndexedDB 原地互通 + 引擎专属配置分槽」**：
1. **原地共用（零迁移、零拷贝）**：聊天记录、角色卡、世界书、预设、头像、多用户账号目录、WebCrypto Vault 加密层。
2. **按引擎自动快照分槽**：
   - `/app/config.yaml` 与第三方扩展启用状态在切换前自动快照至 `/app/.pureluker/engine-slots/<from>/`，切入目标引擎时自动恢复 `/app/.pureluker/engine-slots/<to>/`。
   - `settings.json` 保留共用主体，切换前留存 `settings.<engine>.bak.json` 并执行轻量字段清洗，避免旧版 ST 读到 Luker 新字段报错或互覆扩展设置。

---

## 5. 唯一统一注入点契约（Single Host Anchor）

为彻底终结宿主 UI 在上游 DOM 各处散落插入的问题，确立不可违背的注入契约：

1. **全页面唯一挂载点 `#pureluker_host_anchor`**：
   - 挂载在 Luker 与 SillyTavern 共同稳定存在的顶栏 `#top-settings-holder` 末尾，呈现为与原生风格一致的单个顶栏图标按钮（显示当前激活引擎标识）。
   - 若上游 DOM 未就绪或前端异常崩溃，降级为右下角极简固定胶囊，但全页面任何时刻只允许存在 **1 个** 宿主锚点。
2. **Shadow DOM 强隔离宿主控制中心**：
   - 点击唯一锚点弹出 **Shadow DOM** 隔离的统一「PureLuker 宿主控制中心」，CSS 与上游 100% 隔离，内部分 4 个 Tab 统一收口全部宿主功能：
     - **引擎内核**：Luker ↔ SillyTavern 状态、离线缓存状态、一键热切换；
     - **后端与连接**：纯前端 VFS / 任意远端 ST 或 Luker 后端 / 原生壳模式、外部代理配置；
     - **安全与隐私**：WebCrypto Vault 保险库、本地多用户开关、出站域名授权；
     - **诊断与维护**：访问/错误日志、安全模式、缓存管理。
3. **壳层独立逃生入口（Tauri 桌面 / Android）**：
   - 桌面托盘菜单与独立宿主页 `pureluker-settings.html` 内置引擎切换与安全模式入口；即使当前引擎前端白屏，壳层仍可一键切回另一引擎。
4. **明确白名单例外（不计入额外注入点）**：
   - 声明式品牌链接替换（`src/shim/branding.ts`）；
   - 直接复用 ST / Luker 原生既有按钮（如数据导出直接走上游原有按钮，不重复造 UI）。
5. **旧散落注入清退**：原 `transport-ui.ts` 插入 `luker_endpoint_settings_row` 的独立表单及其他散落 UI 节点统一迁入宿主控制中心。

---

## 6. 全分发形态能力矩阵与技术边界

| 形态 | 定位 | 双核热切 | 接任意后端 | 本地数据持久化 | 技术边界与说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Web / PWA** | 唯一统一在线站（`dist/unified/`） | 支持（SW 懒加载） | 支持 | 稳定（HTTPS / `localhost`） | 废除 `/st/` 独立副站 |
| **Tauri 桌面 / 移动** | 唯一统一原生薄壳 | 支持（Rust 内存表，< 300 ms） | 支持 + LAN 共享 | 稳定 | 安装包仅增 ~3.5 MB，废除 PureTavern 独立包 |
| **浏览器扩展（完整离线版 MV3）** | 装在浏览器里的永久离线双核壳 | 支持（同源热切） | 支持 | 稳定（`chrome-extension://`） | 取代轻量空壳扩展；不加 `<all_urls>`，不抢 TCB 的 CORS 职责 |
| **Single-File HTML** | 便携单文件离线壳 | 支持（内嵌双核归档，重载切换，体积 +~4.7 MB） | 支持 | `file://` 下**不可靠** | 支持 `--engine=` 编单核精简版；`file://` 仅适合离线应急或接远端后端 |
| **CLI / Docker** | 自托管分发与现有目录原位挂载 | 支持 | 支持 + 原位挂载 `./data` | 稳定（`localhost` / 磁盘） | 见第 7 节一行命令原位切换协议 |
| **油猴脚本（`.user.js`）** | **已废除** | — | — | — | 砍掉半路强插耦合形态 |

### 6.1 `file://` 协议与 Worker 边界说明
- **`file://` 协议硬限制**（浏览器内核级限制，无法绕过）：
  1. 禁止注册 Service Worker；
  2. Chromium/Firefox 为 `file://` 分配 Opaque Origin（`null`），更换路径、改名或更新浏览器均可能导致 IndexedDB / `localStorage` 隔离或丢失；
  3. 原生 ESM 相对导入受 CORS 拦截（仅能靠 Single-File 内嵌归档的 `Blob URL` 解压方式启动）；
  4. 直连外部 AI API 发送 `Origin: null` 会触发 CORS 拒绝。
- **浏览器本地 Web Worker**：将 `pureluker-backend.js` 迁入同源 Web Worker（`file://` 下走 `Blob URL` Worker）**完全可行且推荐**，可消除主线程卡顿，但仍受限于 `file://` 自身持久化约束。
- **远端 Cloudflare Worker**：适合作为纯静态/单文件的 **CORS 转发代理**，**不可**作为完整 ST/Luker Node 后端（无完整文件系统与服务端插件生态）。

---

## 7. CLI 一行命令原位切换协议（对齐 ST ↔ Luker 体验）

在任意已有本地或远端 SillyTavern / Luker 目录中，提供零污染的一行命令切换能力（扩展 `@jiozhaoyue/pureluker` CLI）：

1. **原位无侵入直启（推荐主力）**：
   ```bash
   npx @jiozhaoyue/pureluker
   ```
   - CLI 自动嗅探当前目录是否存在 `config.yaml` 与 `data/`；
   - 命中后自动启动 `dist/unified/` 双核壳，并将当前目录真实 `data/`、`config.yaml`、`backups/`、`plugins/` 桥接挂载给 PL；
   - **原目录的 `src/`、`public/`、`git` 工作区零修改**，停止进程即可直接回到原版 `node server.js`。
2. **远端/常驻一行持久化切换与还原**：
   ```bash
   npx @jiozhaoyue/pureluker enable    # 仅在隔离目录 .pureluker/ 写入启动器与配置，不污染原仓库
   npx @jiozhaoyue/pureluker disable   # 一行清理 .pureluker/，100% 退回原 ST/Luker
   ```

---

## 8. 文档与代码强一致性治理（防止 Documentation Drift）

采用业界标准「RFC 提案 + 正式文档同 PR 转正 + 自动化防漂移门禁」四层闭环：

1. **双轨文档生命周期**：
   - 未实现方案统一写入 `docs/rfcs/<topic>.md`（标 `Status: Proposed`），公开评审；
   - 正式 `docs/` 只描述已实现并验收通过的功能；功能合入同一笔提交时将正式用法转正至 `docs/`，并将对应 RFC 置为 `Implemented`。
2. **单一真源自动生成（SSOT → Docs）**：
   - 在 `contracts/` 下维护机器可读声明文件（能力矩阵、引擎清单、注入点清单、形态预算）；
   - 构建脚本同时驱动运行时校验与 `docs/CompatibilityMatrix.md`、`docs/pl-injections.md` 标记区块的自动生成，杜绝手抄两份。
3. **CI 强制同步门禁（`npm run check:docs-sync`）**：
   - 在 `npm run verify` 与 `ci.yml` 中运行 `scripts/check-docs-sync.mjs`，自动校验代码/契约真源与 `docs/` 生成区块零差异，漂移即红灯阻断。
4. **文档即测试（Docs-as-Tests）**：
   - `FrontendHostContract.md` 中的每条公开契约绑定自动化断言（例如 E2E 启动后断言页面内宿主挂载节点严格等于 `1` 个 `#pureluker_host_anchor`；E2E 实测 Luker ↔ ST 热切后聊天数据与 Vault 状态不丢失）。

---

## 9. 分阶段实施路线图（待本 RFC 审阅定稿后启动）

1. **Phase 1（契约真源与门禁先行）**：建立 `contracts/` 声明文件、`scripts/check-docs-sync.mjs` 与 DOM 单点注入断言测试。
2. **Phase 2（统一构建与双核产物）**：改造 `scripts/build.mjs` 输出 `dist/unified/`（`common/` + `engines/{luker,sillytavern}/manifest.json`），移除油猴脚本构建线。
3. **Phase 3（唯一注入点与双核热切换）**：收敛 `src/shim/` 全部宿主 UI 至 `#pureluker_host_anchor` + Shadow DOM 宿主控制中心；实现 Web SW 懒加载热切、无 SW 兜底、VFS 引擎配置槽与 Tauri `shell_server.rs` 内存表热切。
4. **Phase 4（全形态收口与 CLI 原位切换）**：升级浏览器扩展为完整离线双核版、升级 Single-File 支持双核归档、补齐 CLI 自动嗅探 `./data` 与 `enable`/`disable` 命令、砍掉 CI 中 `PureTavern` 并行轨。
5. **Phase 5（文档转正与全量验收）**：跑通 `verify` + 真浏览器 E2E + Tauri 实机冒烟，将正式文档同步转正至 `docs/`，本 RFC 状态置为 `Implemented`。
