# 五大酒馆项目 CI 深度对标与 TauriTavern 融合架构评估（2026-12-26）

> 基于实读 `SillyTavern/SillyTavern`、`funnycups/Luker`、`Darkatse/TauriTavern`、`kwaroran/RisuAI`、`Lianues/PureTavern` 工作流/Cargo manifest、本仓 13 个 `.github/workflows/*.yml` 全量源码与 `src-tauri/Cargo.toml` / `src/runtime/` 架构。

---

## 一、五大酒馆 CI 全量对标表与本轮新抓出的待修细节

| 维度 | `SillyTavern` | `Luker` | `TauriTavern` | `RisuAI` | `PureTavern` | **`PureLuker` 现状（实读 13 个 YAML 核对）** |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Action 供应链锁定** | 精确 Commit SHA 钉扎 + `--ignore-scripts` | tag (`@v5`) + `--ignore-scripts` | tag (`@v7`) | tag | tag | tag (`@v4/@v5`)；**已修复**：`vscode-vsix.yml:55` 切为 `npm ci` 锁定 `apps/vscode-extension/package-lock.json`；**待追加：Commit SHA 钉扎 + Renovate/Dependabot** |
| **PR 质量与边界门禁** | ESLint + 单测 | ESLint + `lint:plugin-imports` + `check-arbitrary-caps.js` | `check:platform/frontend/types/lint/logging/rust-boundaries` + 三 OS Playwright | `pr-check.yml` | — | `ci.yml`：TSC + `release-meta --check-versions` + **`check:rust-boundaries`（已落地）** + `node --check` + `shellcheck` + `actionlint` (`1.7.7`) + `scan-contracts` + `check-glue-budget --strict`（含零引用开发死文件防回流）+ Vitest (`30/30`) + 双目标全模式 CDP E2E + `test:proxies`；**已落地**：`docs/FrontendHostContract.md` |
| **跨 OS 原生校验** | 仅 Docker / npm | release 时构建 | PR 级 Linux/Win/macOS + Android/iOS `cargo check` | `github-actions-builder.yml` | release 时构建 | `ci.yml` `rust-tauri-check`：PR/main 三 OS `cargo check --all-targets` + `cargo clippy --all-targets -- -D warnings` + `vscode-vsix` 打包校验；**已落地**：`rust-mobile-check`（`aarch64-linux-android` + `aarch64-apple-ios` `cargo check` + `src-tauri/src/lib.rs` `#[cfg(not(mobile))]`） |
| **多语言代理测试** | — | — | — | — | `remote-server.yml` (Py/Node/Go) | `scripts/test-proxies.mjs`：Node（含 401/403 SSRF/转发）/ Go（`vet + build + runtime`）/ Python（已改为无副作用 `ast.parse`）；**待追加：Python FastAPI/httpx 运行时冒烟** |
| **安全与供应链扫描** | 最小权限 + `persist-credentials: false` | — | 错峰每周 `cargo-audit` 自动提 PR | `codeql.yml` | — | `security.yml`：CodeQL (`javascript-typescript` + `actions`, `security-extended`)、`dependency-review`（PR diff `high`）、**已落地**：错峰周四 `check-dependency-advisories.mjs --fix-rust` 自动开/更新/关闭 `chore/dependency-advisories` PR；`release.yml` 含 `SHA256SUMS.txt` + `actions/attest-build-provenance@v2`（SLSA/Sigstore）；**待追加：`zizmor`、`gitleaks`、OpenSSF Scorecard** |
| **生态与容器集成** | — | MySQL/Postgres/RustFS tmpfs | Nix / Flatpak 检查 | — | `test-release.yml` | `ecosystem-smoke.yml`：错峰每日 UTC 04:23 对 4 大 T0 社区扩展（`JS-Slash-Runner`/`LittleWhiteBox`/`ST-Prompt-Template`/`st-chatu8`）跑流式二进制 E2E（`continue-on-error: true`）；**待追加：回归自动开/更新单一追踪 Issue、Docker 起容器 `curl /` 冒烟 + Trivy、`ST-pack-transfer` 互操作烟雾** |
| **稳定性与配额治理** | `concurrency` | `concurrency` | 全作业 `timeout-minutes` + 错峰 cron | — | — | 全部 13 个 workflow 均设 `timeout-minutes`、`concurrency`、错峰 cron、`retention-days`、目标隔离 `.cache/webpack/<target>`、3 次退避重试、保护分支回退 PR、`$GITHUB_STEP_SUMMARY`；**已落地**：`dev-preview.yml` 改为 `workflow_run` 依赖 `CI` 成功触发并复用 `web-dist` artifact |
| **工具链版本锁定** | lockfile | lockfile | lockfile | lockfile | lockfile | `_desktop.yml` / `_mobile-tauri.yml` 仍使用 `npx --yes @tauri-apps/cli@2`；**待追加：精确锁 `@tauri-apps/cli` 与 `actionlint` 校验和** |

### 按 ROI 排序的下一批 CI 升级项
1. **已落地降本与 L2 治理**：`dev-preview.yml` 改 `workflow_run` 复用 `CI` `web-dist` 产物；`clippy -D warnings`；`vscode-vsix.yml` `npm ci`；`scripts/check-rust-boundaries.mjs`；`docs/FrontendHostContract.md`；`ci.yml` `rust-mobile-check`（Android/iOS `cargo check`）；`security.yml` `check-dependency-advisories.mjs --fix-rust` 自动提/关 PR。
2. **供应链加固**：全部 GitHub Actions tag 钉扎为精确 Commit SHA + Renovate/Dependabot；`@tauri-apps/cli@2` 改为精确版本锁；`security.yml` 增补 `zizmor`（Actions 审计）与 `gitleaks`（密钥防泄漏）。
3. **运行态与生态闭环**：`_docker.yml` 增加起容器健康探针 + Trivy 漏洞扫描；`ecosystem-smoke.yml` 失败自动开/更新单一追踪 Issue；增加 `ST-pack-transfer` 跨端数据包互操作烟雾测试。

---

## 二、核心评估：既然已在 Web 里运行后端，能否把 TauriTavern 融入当前 PureLuker 架构？

### 一句话结论
**不能也不应将 `Darkatse/TauriTavern` 的 Rust 后端整体编入 PureLuker Web 主线。** 「在 Web 里跑上游 JS Express 后端」与「把原生 Rust Clean Architecture 后端编成 WASM 跑进浏览器」之间存在**运行时、架构主旨与维护成本的三重根本差异**。但二者可在**协议互通、工程门禁、局部纯计算 WASM 插件与双宿主定位**四个层面高性价比协同。

### 1. 为什么 PureLuker 能“在 Web 里运行后端”，而 TauriTavern 整体进 Web 行不通？

| 对比维度 | PureLuker 现行路线（JS Express 直跑） | TauriTavern 路线（Rust Clean Architecture → WASM） |
| :--- | :--- | :--- |
| **执行载体与运行时** | 上游 `Luker`/`SillyTavern` 本身是 Node.js/JS；`src/runtime/` 仅补齐 `fs`（`idb` VFS）、`http`/`https`（`smartFetch`）、`express-bridge`（内存 CookieJar + `Request`/`Response` 转换）即可浏览器原生执行，零线程模型冲突 | 19 个 crate 组成的原生 Cargo workspace，依赖图：`tauritavern`（宿主）→ `tt-adapter-*`（14 个适配器）→ `tt-application` → `tt-ports` / `tt-contracts` → `tt-domain` |
| **硬阻塞依赖** | 仅需把 `simple-git`/原生插件/LAN 监听等真实边界标为 `501`；`just-bash/browser` 与 `js-tiktoken` 原生纯 JS 懒加载 | **`tt-application` 硬依赖 `tokio = { features = ["rt-multi-thread"] }`**（浏览器单线程 WASM 无多线程事件循环）；14 个 `tt-adapter-*` 硬绑定 `tauri`、`tauri-plugin-{fs,dialog,opener,notification,clipboard-manager}`、`tokio` (`fs`/`net`)、`reqwest` (`http2`/`rustls`/`socks`)、`rayon`、`triviumdb`、`zstd`（汇编/SIMD）、`tracing-appender`、`dunce`、MCP 子进程与原生 Git |
| **产物体积与加载开销** | `pureluker-backend.js` 仅 **3.59 MB**（Luker）/ **2.06 MB**（ST）；`pureluker-shim.js` **64.7 KB**；Lite 单文件 **12.27 MB**（Luker）/ **8.48 MB**（ST）；`nodeRss` 实测 75–151 MB | 若强行重写 14 个浏览器端 adapter（把 `reqwest` 换 `fetch`、`triviumdb`/`fs` 换 IDB、`tokio` 换单线程 executor、砍掉 `rayon`/MCP/Git），会引入数 MB WASM + `wasm-bindgen` 跨边界 JSON 序列化开销，同时丢失浏览器原生流式与调试友好性 |
| **上游兼容与功能覆盖** | **零自研后端业务**；`sync-upstream.yml` 每天自动拉取 `funnycups/Luker`（492/504 路由）与 `SillyTavern/SillyTavern`（327/339 路由），验证通过直接跟进 | TauriTavern 是面向 **SillyTavern** 的独立重写后端，**不含 Luker 独有的 `sync-backends`、`update-center`、双阶段 Webpack+Rollup 打包与内置扩展**；引入它会把 PureLuker 拖入“维护第三套后端 + 双套前端契约”的泥潭，直接违背纯胶水与零分叉主旨 |
| **原生薄壳对照** | PureLuker 的 `src-tauri/Cargo.toml` 仅 **21 行**（`tauri` + `reqwest` + `serde` + `futures-util`），只提供 HTTP/SSE 转发与多 WebView 原语（`host_wv_*`），桌面/移动/Web/单文件共用同一套前端内嵌后端 | TauriTavern 原生宿主是重型 Rust 桌面/移动端应用（强系统集成、原生文件库与数据库性能优势明显），适合需要原生高性能后端的独立安装包场景 |

### 2. 分层融合路线评估（按 ROI 从高到低）

| 融合层级 | 具体方案 | 收益 | 成本 / 风险 | 建议 |
| :--- | :--- | :--- | :--- | :--- |
| **L1 协议与数据互通** | 继续以 `tavern-bridge-spec`（`__HOST_BRIDGE__` 中立桥接契约）与 `ST-pack-transfer`（四端 ST/Luker/PureLuker/TauriTavern 数据包互转）打通双方，零源码耦合 | 用户可在 PureLuker Web/PWA 与 TauriTavern 原生端之间无缝迁移角色卡/聊天/预设/扩展（如 `ST-Vertex-PayGo` 已按中立桥接与 TauriTavern 分路适配） | 极低 | **立即坚持（主力路线）** |
| **L2 工程治理与门禁借鉴** | 吸收 `check-rust-crate-boundaries.mjs`（依赖方向门禁）、`docs/FrontendHostContract.md`（宿主 ABI 契约规范）、PR 级跨 OS + 移动端 `cargo check`、错峰 `cargo-audit` 自动提 PR | 显著提升 PureLuker 薄壳与多端 CI 稳定性，不触碰运行时架构 | 低 | **推荐优先落地** |
| **L3 局部纯计算 WASM 插件** | 仅 **`tt-domain`**（仅依赖 `chrono`/`indexmap`/`rand`/`serde`/`serde_json`/`thiserror`/`ttsync-contract`/`uuid`/`url`，无 I/O 与 Tauri 耦合）关闭部分特性后理论可编 `wasm32-unknown-unknown`；若未来遇到超大规模聊天 JSONL 解析、向量相似度或 PNG 元数据瓶颈，可作为**按需懒加载可选加速块** | 可选提升重 CPU 场景性能，不侵入 Lite 包体与 `pureluker-backend.js` | 中（需验证无 `tt-domain` 特征回归及跨边界序列化是否真的比 JS 快） | **按需探索，先 benchmark 再上** |
| **L4 整体 Rust 后端编入 Web** | 将 `tt-application` + 14 个 `tt-adapter-*` 移植/重写到 `wasm32` 替代 Express 运行时 | 无明显功能增益，反而丧失 Luker 特性与上游自动同步 | 极高（本质是新开第四个独立酒馆项目） | **明确不推荐** |

### 3. 一句话定位总结
- **PureLuker**：轻胶水、零自研后端业务、浏览器原生直跑原版 `Luker`/`SillyTavern` JS Express 源码 + 12 MB 单文件/PWA/薄壳全端统一。
- **TauriTavern**：重型原生 Rust Clean Architecture 重写后端（仅面向 ST 语义），擅长原生桌面/移动 I/O 与并发性能。
- **最佳关系**：**双向互通的互补兄弟架构**，而非将 Rust 后端塞进 Web 相互替代。
