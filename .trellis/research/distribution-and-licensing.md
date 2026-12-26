# PureLuker 分发形式与 AGPL-3.0 协议合规评估（2026-12-26）

> 基于实测仓库根目录 `LICENSE`、`package.json`、`apps/vscode-extension/{LICENSE,package.json}`、`apps/harmony/oh-package.json5`、`src-tauri/Cargo.toml`、`RELEASING_cn.md`、`upstream.lock.json`、`.upstream/LICENSE`、`.upstream-sillytavern/LICENSE`、`dist/web/` 与直接运行时依赖 `node_modules/*/package.json` 的核查结果，以及主流分发平台现行政策。

---

## 一、仓库实测协议现状与 3 项合规隐患

### 实测事实
| 对象 | 声明许可证 | 实测细节 |
| :--- | :--- | :--- |
| 上游 `funnycups/Luker`（`upstream.lock.json`） | `AGPL-3.0` | `.upstream/LICENSE` 为标准未修改 GNU AGPLv3 全文（34,523 字节），无额外 §7 附加条款；部分文件（如 `public/scripts/lib/before-unload-coordinator.js`）带 `SPDX-License-Identifier: AGPL-3.0-or-later` |
| 上游 `SillyTavern/SillyTavern`（`targets/sillytavern.lock.json`） | `AGPL-3.0` | `.upstream-sillytavern/LICENSE` 同为标准未修改 GNU AGPLv3 全文（34,523 字节） |
| PureLuker 直接运行时依赖（6 项） | `MIT` / `ISC` | `@noble/hashes` (MIT)、`buffer` (MIT)、`events` (MIT)、`fflate` (MIT)、`idb` (ISC)、`js-tiktoken` (MIT)，均与 `AGPL-3.0` 兼容 |
| PureLuker 仓内清单文件 | `AGPL-3.0-only` | `package.json`、`apps/vscode-extension/package.json`、`apps/harmony/oh-package.json5`、`src-tauri/Cargo.toml`、`README.md`、`README_cn.md` 均声明 `AGPL-3.0-only` |

### 待修复的 3 项合规隐患
1. **许可证全文缺失**：根目录 `LICENSE` 与 `apps/vscode-extension/LICENSE` 目前仅为 17 行摘要（仅附 `https://www.gnu.org/licenses/agpl-3.0.txt` 外链），未包含完整 GNU AGPLv3 正文。AGPL-3.0 §4/§5/§6 要求随再分发副本附带许可证全文副本。
2. **SPDX 标识与正文措辞矛盾**：各清单文件声明 `AGPL-3.0-only`，但根目录与扩展目录 `LICENSE` 第 10 行写有 `or (at your option) any later version`（对应 `AGPL-3.0-or-later` 语义）。必须统一为单一表述（二选一：`AGPL-3.0-only` 删去该半句，或全仓清单改为 `AGPL-3.0-or-later`）。
3. **构建产物未随附许可证与对应源码锚点**：实测 `dist/web/` 目录内无任何 `LICENSE` / `COPYING` / `NOTICE` 文件，亦未在前端可见入口或 `singlefile` HTML 中附带对应源码获取链接（含 `PureLuker` 仓库 commit 与 `upstream.lock.json` 锁定 commit）。向用户分发打包好的 Web/PWA、单体 HTML、Docker、VSIX、APK、IPA 或用于网络服务时，必须满足 AGPL-3.0 §6（对应源码提供）与 §13（远程网络交互用户源码入口）。

---

## 二、商标、命名与上下游边界

- **AGPL-3.0 §7(e) 商标分离**：开源许可证只授权版权代码，不授予上游商标或徽标使用权。`PureLuker` / `PureTavern` 已独立命名并使用自绘黑白图标，未冒充官方 `Luker` 或 `SillyTavern`，符合上游 `funnycups/Luker` 的做法。
- **署名保留**：再分发时须保留原作者版权声明（SillyTavern 贡献者、funnycups/Luker 贡献者、PureLuker 贡献者），并注明已作出的修改（静态化、无后端运行时、品牌词替换）。
- **零上游源码入仓的合规边界**：Git 源码仓零上游代码不免除**发布产物**（Pages、Release Zip、单文件 HTML、Docker、npm 预编译包、VSIX、APK 等）的 AGPL-3.0 义务——只要产物内含上游编译/打包代码，该产物即受 AGPL-3.0 约束。

---

## 三、已具备的分发形态（基线）

- GitHub Pages（`/` `PureLuker`、`/st/` `PureTavern`、`/docs/` 文档站、根目录通用寄生 `pure-shim.js`）
- GitHub Release（附 `SHA256SUMS.txt` 与 SLSA Build Provenance Attestation）：`web.zip`、`singlefile-lite.html`、`singlefile-full.html`、Tauri 2 桌面 6 组合、Android APK、iOS 未签名侧载 IPA、VS Code `.vsix`、HarmonyOS `staged-src.tar.gz`（有 DevEco CLI 时出未签名 `.hap`）
- Docker 多架构镜像：`ghcr.io/jiozhaoyue/pureluker`（`linux/amd64` + `linux/arm64`）
- 仓库一键脚本与无状态 CORS 代理：`start.sh` / `Start.bat` + `proxy/{node,go,python}`

---

## 四、可扩展分发渠道全矩阵与协议核查

| 类别 | 分发渠道 | AGPL-3.0 协议合规性 | 架构适配度与关键限制 | 建议优先级 |
| :--- | :--- | :--- | :--- | :--- |
| **JS / Node 包** | **npm**（如 `npx @jiozhaoyue/pureluker`） | ✅ **完全兼容** | 当前 `package.json` 为 `"private": true` 且无 `bin`/`files`。推荐发**独立轻量 CLI 静态服/代理包**（或 CI 发布预构建 `dist/web` 静态包并随包附带完整 `LICENSE` + 源码链接），避免企业下游把 AGPL 库误当普通依赖引入导致 SCA 告警；`proxy/node` 亦可单独发 `npx` 启动器 | **P0** |
| **JS / Node 包** | **GitHub Packages / JSR** | ✅ 兼容 | GitHub Packages 需登录拉取体验不如 npm；JSR 面向纯 TS 源码库，不适合打包后的静态 Web 产物 | P3 |
| **JS / CDN** | **jsDelivr / unpkg**（挂载 npm/GitHub） | ✅ 兼容（需附许可证与源码链接） | 适合零配置分发 `pure-shim.js` 寄生脚本与 `pureluker-overlay` 静态资源；注意单文件大小限制与中国大陆/海外 CDN 稳定性 | P2 |
| **Linux 包管理** | **AUR**（`pureluker-bin` / `pureluker`） | ✅ **完全兼容** | Arch 社区原生欢迎 AGPL-3.0。`pureluker-bin` 直接拉取 GitHub Release 产物并校验 `SHA256SUMS`（成本极低、CI 可自动更新）；源码包需拉取锁定上游 commit 并离线构建 | **P0** |
| **Linux 包管理** | **AppImage / `.deb` / `.rpm`** | ✅ **完全兼容** | Tauri 2 原生可直接产出，直接挂在现有 GitHub Release | **P1** |
| **Linux 包管理** | **Nix Flake / Nixpkgs** | ✅ **完全兼容** | 仓内提供 `flake.nix`（供自建与 NixOS 声明式部署）；进 Nixpkgs 主仓须离线固定 `cargoHash` 与上游 `fetchFromGitHub` | P2 |
| **Linux 应用商店** | **Flathub (Flatpak)** | ✅ **完全兼容** | **强制完全离线构建**：须提前生成 `cargo-sources.json` 与 `node-sources.json` 并把上游锁定 tarball 纳入 manifest `sources`，同时配 `.desktop` 与 AppStream `metainfo.xml`；WebKitGTK 直接用 `org.gnome.Platform` | P2 |
| **Linux 应用商店** | **Snapcraft (Snap)** | ✅ 兼容 | 可行，但桌面社区口碑与 WebKitGTK 沙箱调试成本不如 Flatpak/AppImage | P3 |
| **macOS / Linux** | **Homebrew Tap / Cask** | ✅ **完全兼容** | 最省心：自建 `homebrew-tap`（Cask 指向 GitHub Release `.dmg`，Formula 亦可托管 `proxy/go` 二进制），CI 发版自动提 PR | **P0** |
| **Windows 包管理** | **Scoop Bucket** | ✅ **完全兼容** | 最轻量化：自建 JSON manifest 指向 GitHub Release 便携包/安装包，CI 发版自动更新；无审核排队 | **P0** |
| **Windows 包管理** | **WinGet**（社区开源仓） | ✅ **完全兼容** | 非 Microsoft Store：Manifest 指向 GitHub Release 安装器并标明 `AGPL-3.0-only` 与源码仓 URL；可提交 PR 至社区 `microsoft/winget-pkgs` | **P1** |
| **Windows 包管理** | **Chocolatey** | ✅ 兼容 | 审核周期相对长，优先级低于 Scoop / WinGet | P3 |
| **Android 侧载 / 商店** | **Obtainium**（JSON 订阅源） | ✅ **完全兼容** | 零审核：直接追踪 GitHub Release APK 与校验和 | **P0** |
| **Android 侧载 / 商店** | **IzzyOnDroid** | ✅ **完全兼容** | 明确批准 AGPL-3.0；直接索引 GitHub Release APK 与公开源码仓，比 F-Droid 门槛低得多 | **P1** |
| **Android 侧载 / 商店** | **F-Droid** | ✅ **完全兼容** | **严格纯源码离线构建 + 可复现构建要求**：需 `cargo vendor`、锁定 `package-lock.json`、固定 `@tauri-apps/cli` 与上游 tarball，零闭源二进制/遥测；工作量较大 | P2 |
| **iOS 侧载** | **AltStore / SideStore Source** | ✅ **完全兼容** | 仓内或 Pages 托管一份 `altstore-source.json` 指向 GitHub Release IPA 并附源码链接即可零成本支持一键订阅更新 | **P1** |
| **IDE 扩展市场** | **Open VSX** & **VS Code Marketplace** | ✅ **完全兼容** | 扩展本体已通过 `.vsix` 构建验收，已由 `publish-registries.yml` 复用同一份 `.vsix` 双路发布（分别守卫 `OVSX_PAT` / `VSCE_PAT`）；须随附完整 `LICENSE` 与 `THIRD_PARTY_NOTICES.txt` | **P1** |
| **商业应用商店** | **Microsoft Store / Apple App Store / Google Play** | ❌ **按项目原则排除** | 明确不走商业化应用商店路线（其中 Apple App Store 亦因专有 EULA/DRM/反逆向条款与 AGPL-3.0 事实不兼容） | **排除** |
| **浏览器扩展 / 油猴** | **Chrome Web Store / Edge / Firefox AMO** | ✅ **完全兼容** | 可将轻量 `pure-shim.js` 或启动器打包为独立 WebExtension（需声明源码链接、单一用途、无混淆）；`Firefox AMO` 对源码构建审查严格需提供复现说明 | P2 |
| **浏览器扩展 / 油猴** | **GreasyFork**（`pure-shim.js` 油猴脚本） | ✅ 协议兼容 / ⚠️ **平台规则受限** | GreasyFork **严禁发布压缩/混淆代码**，且禁止上传“核心逻辑全从远端拉取的空壳脚本”；若发布 `pure-shim.js`，必须输出**未压缩可读 JS** 且避免动态拉取未白名单远端逻辑（可用 GitHub Raw / Pages 直链装油猴作为零限制替代） | P2（建议直接托管 Pages/GitHub Raw） |
| **Web / 边缘 / 自托管** | **Cloudflare Pages / Vercel / Netlify / Render** | ✅ **完全兼容** | 仓内补齐一键 Deploy 模板或 `wrangler.toml` / `netlify.toml` / `docker-compose.yml`（可同仓附 `proxy/node` 或 CF Worker 无状态 CORS 代理模板） | **P0** |
| **容器 / NAS 应用市场** | **Docker Hub / GHCR + CasaOS / Umbrel / TrueNAS / Unraid** | ✅ **完全兼容** | 已有 `ghcr.io` 多架构镜像；补一份 `docker-compose.yml` 与商店模板即可零改码触达自托管/NAS 用户 | **P1** |
| **静态归档 / 去中心化** | **PWA 离线包 / Archive / IPFS** | ✅ **完全兼容** | 本身已支持单文件 HTML 与 PWA；可选固定到 IPFS/Pinata 作为防失联镜像 | P3 |
| **其他生态（Python / Rust）** | **PyPI / Crates.io** | ✅ 兼容 | 仅适合独立分发 `proxy/python` 或未来独立 CLI 工具；不适合承载 42 MB 前端静态资源 | P3 |

---

## 五、按 ROI 排序的推荐落地路线

1. **先修协议底座（必修前置）**：
   - 将根目录 `LICENSE` 与 `apps/vscode-extension/LICENSE` 替换为完整未修改 GNU AGPLv3 正文（34,523 字节）。
   - 统一 `AGPL-3.0-only` 与 `AGPL-3.0-or-later` 表述（全仓清单、README、LICENSE 头文件三方一致）。
   - 在构建管线（`scripts/build/`、`scripts/build-singlefile.mjs`、VSIX、Docker）自动随附 `LICENSE` 全文、`THIRD_PARTY_NOTICES.txt`（注明上游仓库、锁定 commit、`SillyTavern` 与 `funnycups/Luker` 版权归属及主要修改说明）以及 UI 可见的源码仓库入口（满足 §6 / §13）。
2. **最低成本第一梯队（P0，CI 全自动）**：
   - **npm CLI 启动器包**（`npx @jiozhaoyue/pureluker`，仅静态服/代理或附带 `LICENSE` 的预构建静态包）
   - **AUR**（`pureluker-bin` 拉取 GitHub Release 校验 `SHA256SUMS`）
   - **Homebrew Tap**（Cask + `proxy/go` Formula）& **Scoop Bucket**（JSON manifest）
   - **Obtainium**（Android）+ **AltStore Source JSON**（iOS，挂 Pages）+ **docker-compose.yml / Cloudflare Pages** 一键部署模板
3. **第二梯队（P1）**：
   - **Open VSX + VS Code Marketplace**（复用同一份已验收 `.vsix`）
   - **WinGet** 社区开源清单 & **IzzyOnDroid**（Android FOSS 索引）
   - **NAS 模板**（CasaOS / Unraid / TrueNAS）

---

## 六、浏览器扩展 / 油猴专项评估（2026-12-26 实测）

- **现状与 CI（已落地，`6c2371d` + 本地统一设置中心待验绿提交）**：已新增 `apps/browser-extension/`、`scripts/build-browser-extras.mjs` 与 `.github/workflows/browser-ext.yml` 并接入 `ci.yml` / `release.yml`；本地已升级为 `src/shim/host-settings.ts` + `src/settings/host-settings-ui.ts` + `scripts/build/host-settings-ui.mjs` 单真源统一设置中心（Web/PWA/桌面/移动/鸿蒙/VS Code/扩展/油猴共享同一份 UI 与键名，油猴改用 `GM_registerMenuCommand` + `allowedOrigins` 白名单 + 双向同步，零手改 JS）。
- **实现难度**：
  - **油猴寄生切换脚本（`pureluker-host.user.js`）**：**很低**。给 `pure-shim.js` 包一层 `// ==UserScript==` 头（`@run-at document-start`、`@grant none`）即可注入同源运行中的 Luker / SillyTavern；但因 GreasyFork 禁压缩且禁远端空壳，建议通过 GitHub Pages / Raw 直链安装，不走 GreasyFork。
  - **完整浏览器扩展（MV3）**：**中等**。轻量启动器壳（打开 PWA/Pages + 注入 `pure-shim.js`）容易；但若要把 42.65 MB / 2,410 文件的完整 Web 包塞进扩展本地资源，则体积臃肿，且需改造 `index.html` 内联启动脚本与 worker/blob 策略以绕开 MV3 严格 CSP 与扩展自身 Service Worker 冲突。
- **性能**：`pure-shim.js` 仅 **65 KB**（gzip 约 20 KB）。在 `host` 模式下零拦截直通 `fetch`/`XHR`/`WebSocket`，开销近乎 **0**；仅在切到 `pure` 模式时才异步加载 `pureluker-backend.js`（3.6 MB）+ `pureluker-overlay.json`（2.6 MB），实测 E2E 页面 JS 堆约 90–145 MB。
- **用法**：
  1. 寄生切换：在已有 Luker / SillyTavern 同源页面通过反代 `sub_filter`、`index.html` 单行 `<script src="./pure-shim.js">` 或 `@run-at document-start` 油猴注入，通过 `?pureluker=host|pure` 或 `window.__PURELUKER_SHIM__.host.toggle()` 切换。
  2. 配合外部浏览器扩展（如无 CORS 桥接扩展）：必须在真实浏览器中打开纯前端部署版（Pages / Docker / 本地静态服 / HTTP 单体 HTML）；外部扩展设 `run_at: "document_start"`（MV3 设 `world: "MAIN"`）抢在 `pureluker-shim.js` 前包裹 `globalThis.fetch`，`src/shim/smart-fetch.ts` 已内置防递归探测自动协作。
