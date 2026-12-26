# PureLuker 分发产物、版本形态与前后端兼容笛卡尔矩阵

本文档定义 PureLuker（PL）与 SillyTavern 目标（PT）在全部载体形态、Single-File HTML 版本、CI 发版产物以及前后端跨接场景下的完整能力边界与兼容策略。

## 1. PL vs PT 目标 × 载体形态全量矩阵

| 载体形态 | PL（`target=luker`）现状 | PT（`target=sillytavern`）现状 | 说明 |
| --- | --- | --- | --- |
| 在线 Web / PWA（GitHub Pages） | 正式发布 | 无（仅每日 CI 定时构建验证） | `.github/workflows/sillytavern.yml` 仅跑 `verify-st`，不部署不发版 |
| 静态 Web 压缩包（`-web.zip`） | 正式发布 | 无 | 供自建静态服务器 / Nginx / Cloudflare Pages 部署 |
| Single-File HTML（Lite） | 正式发布（~12.4 MB，上限 18 MB） | 无（`build_singlefile: false`） | 剔除可选重型 lazy chunk |
| Single-File HTML（Full） | 正式发布（~29.3 MB，上限 70 MB） | 无 | 全量内嵌，面向严格气隙离线归档 |
| Desktop App（Tauri：Win / macOS / Linux） | 正式发布 | 无 | Linux `.AppImage`/`.deb`/`.rpm`、macOS `arm64`/`x64` `.dmg`、Win `.exe`/`.msi` |
| Android App（Tauri APK） | 正式发布 | 无 | 仅 `arm64` APK |
| iOS App（Tauri 未签名 IPA） | 流水线已接入（需 AltStore/SideStore 自签） | 无 | `v0.1.0-rc.2` 尚未补齐附件 |
| HarmonyOS App（HAP / 源码包） | 流水线已接入 | 无 | `v0.1.0-rc.2` 尚未补齐附件 |
| VS Code 扩展（`.vsix`） | 流水线已接入 | 无 | `v0.1.0-rc.2` 尚未补齐附件 |
| 浏览器扩展（MV3 `.zip`）与油猴脚本（`.user.js`） | 流水线已接入 | 无 | 用于真实浏览器中突破跨域 CORS 限制，`v0.1.0-rc.2` 尚未补齐附件 |
| Docker 静态镜像（`ghcr.io/jiozhaoyue/pureluker`） | 正式发布 | 无 | 纯静态镜像（非 Release 附件） |

## 2. Release 应有最大资产清单 vs `v0.1.0-rc.2` 实测缺口

`release.yml` 完整收敛后，单次正式发版理应包含 **17 个产物附件 + 1 个 `SHA256SUMS.txt` = 18 个附件**（另推送 GHCR Docker 镜像）：

| 分类 | 应有资产 | `v0.1.0-rc.2` 状态 | 备注 |
| --- | --- | --- | --- |
| Web / HTML（3） | `-web.zip`、`-singlefile-lite.html`、`-singlefile-full.html` | 缺 1（仅旧单版 `-singlefile.html`） | 需切换为 `lite` + `full` 双文件 |
| Desktop Linux（3） | `amd64.AppImage`、`amd64.deb`、`x86_64.rpm` | 3/3 齐全（但多漏出 2 个构建垃圾） | 泄漏了 `linuxdeploy-*.AppImage` 与 `linuxdeploy-plugin-appimage.AppImage`（`_desktop.yml` 通配过宽） |
| Desktop macOS（2） | `aarch64.dmg`、`x64.dmg` | 2/2 齐全 | — |
| Desktop Windows（2） | `x64-setup.exe`、`x64_en-US.msi` | 2/2 齐全 | — |
| Android（1） | `android-arm64.apk` | 1/1 齐全 | — |
| iOS（1） | `ios-unsigned.ipa` | **缺失** | — |
| HarmonyOS（1） | 鸿蒙包（`.hap` / 打包件） | **缺失** | — |
| VS Code（1） | `.vsix` | **缺失** | — |
| 浏览器桥（2） | MV3 扩展 `.zip` + `.user.js` | **缺失（2/2）** | — |
| 校验（1） | `SHA256SUMS.txt` | 1/1 齐全 | — |

## 3. Single-File HTML 版本差异与后端连接能力

| HTML 形态 | 打开协议 | 本地 IndexedDB 持久化 | Service Worker（含第三方扩展 CSS/JS） | 连接原生后端（Luker / ST） |
| --- | --- | --- | --- | --- |
| Single-File Lite（~12.4 MB） | `http(s)://` | 完整支持 | 完整支持（需安全上下文 HTTPS / `localhost`） | 支持（需目标后端放行 CORS 或配 CORS 代理/浏览器扩展桥） |
| Single-File Full（~29.3 MB） | `http(s)://` | 完整支持 | 完整支持（需安全上下文 HTTPS / `localhost`） | 支持（同上，且自带全量离线 chunk） |
| Single-File Lite / Full | `file://` 直接双击 | 受限（浏览器隔离策略不一，存在丢失风险） | 不支持 | 基本受阻（`Origin: null` 会被绝大多数后端 CORS 拦截，除非代理显式放行 `null`） |

## 4. 前后端跨接兼容笛卡尔矩阵（前端载体 × 目标后端）

| 前端 / 壳体 | 无后端（纯前端 IndexedDB） | 连接原生 Luker 后端 | 连接原生 SillyTavern（ST）后端 | 品牌显示与切换建议 |
| --- | --- | --- | --- | --- |
| **PureLuker Web / PWA** | 原生满血（含第三方扩展 VFS + SW 加载） | 兼容（通过「用户设置 → 运行模式」转发 `/api/*`，需 CORS 或桥） | 半残（基础对话/角色卡/预设/世界书可用；Luker 独有工作台/记忆图谱/编排器 404） | 接原生后端时应关闭 PL 品牌替换；检测到 ST 后端应提示/直接跳转至 ST 后端原生页面 |
| **PureLuker Single-File HTML（HTTP/HTTPS）** | 原生满血（Lite 轻量 / Full 全量气隙离线） | 兼容（需 CORS 或桥） | 半残（同上） | 同上 |
| **PureLuker App 壳（Desktop / Android / iOS / 鸿蒙）** | 原生满血（内置单套 PL 前端，**不背双前端**） | 兼容（可转发 `/api/*` 或 WebView 直连宿主） | 最佳路径：探测为 ST 后直接由 WebView 导航加载 ST 后端自吐的原生前端 | 绝不内置两套前端（单套逻辑已 ~42.8 MB）；靠 WebView 直连 ST 实现 100% 原生 ST 前端 |
| **原版 Luker Full App** | 不适用（自带完整 Node.js 本地后端） | 原生满血（支持本地/远程切换） | WebView 直连可打开 ST 原生前端，但 ST 前端不识别 `window.Luker*` 原生桥 | 原生通过 `app-endpoint-controls.js` 的 `#luker_endpoint_settings_row` 切换 |
| **原版 Luker Lite App** | 不支持（无内置后端、无内置前端） | 原生满血（纯 WebView 直连远程 Luker URL + 后台保活） | 可打开 ST 原生前端，但无专门 ST 适配：ST 页面不渲染 Luker 原生「服务器地址 / 后台保活 / 刷新」按钮 | 仅靠系统通知栏 Endpoint 动作或清数据切地址 |
| **ST 原生前端 / ST App** | 不适用 | 协议层基本兼容（Luker 兼容 ST 基础 `/api/*` 与数据格式），但无法使用 Luker 独有功能 | 原生满血 | 若 ST App 为纯 WebView 壳指向 Luker URL，则自动加载 Luker 原生前端，100% 满血 |

## 5. 第三方扩展目录兼容规范

- **用户扩展**（默认，`global: false`）：写入 `/app/data/<user>/extensions/<ext>/`，按账号隔离并随数据目录迁移。
- **全局扩展**（`global: true`）：写入 `/app/public/scripts/extensions/third-party/<ext>/`，多账号共享。
- **PureLuker 保障**：Service Worker（`sw.js`）拦截 `/scripts/extensions/third-party/*` 时按序查询用户扩展目录、全局扩展目录及任意用户 handle 目录，并在安装完成后立即执行 `vfs.flush()`，确保无论安装用户扩展还是全局扩展均可正常加载 CSS / ESM JS 与静态资源。
