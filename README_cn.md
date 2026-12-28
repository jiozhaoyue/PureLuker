<a name="readme-top"></a>

<div align="center">

# PureLuker

[English](./README.md) | **简体中文**

[![GitHub Stars](https://img.shields.io/github/stars/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/forks)
[![GitHub Issues](https://img.shields.io/github/issues/jiozhaoyue/PureLuker.svg?style=flat)](https://github.com/jiozhaoyue/PureLuker/issues)
[![License](https://img.shields.io/github/license/jiozhaoyue/PureLuker.svg?style=flat)](./LICENSE)
[![在线体验](https://img.shields.io/badge/在线体验-PureLuker-orange?style=flat)](https://jiozhaoyue.github.io/PureLuker/)
[![文档站](https://img.shields.io/badge/文档-PureLuker-blue?style=flat)](https://jiozhaoyue.github.io/PureLuker/docs/)
[![下载发布版](https://img.shields.io/badge/下载-Releases-3ddc84?style=flat)](https://github.com/jiozhaoyue/PureLuker/releases)

</div>

---

PureLuker 让你在浏览器里免后端直接运行 [Luker](https://github.com/funnycups/Luker)。

- 打开网页或单个 HTML 文件即可开聊，无需安装 Node.js、无需终端、无需维护后端服务
- 内置 IndexedDB 虚拟文件系统，角色卡、聊天记录、世界书、预设与第三方扩展全部本地持久化
- 完整保留 Luker 原生界面与 API 连接方式，可在「用户设置」中随时切换连接原生 Luker / SillyTavern 后端
- 提供静态 Web/PWA、单体 HTML、Docker 镜像及桌面、VS Code、Android、iOS、鸿蒙多端薄壳

## PureLuker 是什么

PureLuker 是 [funnycups/Luker](https://github.com/funnycups/Luker) 的纯前端运行时与全平台薄壳。它将 Luker 的服务端逻辑编译运行于浏览器内部，依托 IndexedDB 与 Service Worker 完成本地读写，实现真正的零后端部署。

PureLuker 与 Luker 及 [SillyTavern](https://github.com/SillyTavern/SillyTavern) 保持**双向 100% 数据兼容**，角色卡、世界书、预设与聊天记录均可无损迁移。

## 核心亮点

### 零后端 Web / PWA 与单体 HTML

在任意现代浏览器中直接打开 [jiozhaoyue.github.io/PureLuker](https://jiozhaoyue.github.io/PureLuker/) 即可使用，支持安装为离线 PWA；也可在 [Releases](https://github.com/jiozhaoyue/PureLuker/releases) 下载全量单体 HTML，放到任意静态空间或本地 HTTP 服务即可运行。

### 完整保留 Luker 原生体验

原生保留工作台、记忆图谱、多智能体编排、角色卡工作台、预设助手及原生 OpenAI 兼容 API 配置。支持直接在纯前端环境安装与加载 GitHub 第三方扩展。

### 跨域代理与原生后端按需切换

当外部 API 或 Git 仓库受浏览器 CORS 限制时，可使用零留存、零后端信息暴露的 [Cloudflare Worker 无状态 HTTPS/SSE 中转网关](./proxy/cloudflare-worker/README_cn.md)（不落盘、零日志、空体错误码、响应头严格白名单、强制上游 HTTPS）或安装配套浏览器扩展桥。需要接入本地或远程服务器时，直接在**用户设置 → PureLuker 运行时与数据**中切换至原生 Luker / SillyTavern 后端。

### 本地快照与同源宿主同步

随时将完整本地数据导出或导入为 JSON 快照；与宿主同源部署时，支持一键同源拉取与同源回灌。

### 多平台薄壳分发

覆盖静态 Web/PWA、Docker 镜像（`ghcr.io/jiozhaoyue/pureluker`）、桌面端（Tauri）、VS Code 扩展及移动端（Android / iOS / 鸿蒙）。注：如需配合第三方 Chrome/Edge/Firefox 浏览器扩展使用，请在真实浏览器中运行 PureLuker（桌面/移动端 WebView 不支持加载浏览器扩展）。

### 统一壳、多用户工作区与本地静态加密

- **桌面与手机统一壳（Tauri v2）** — 内嵌纯 Rust HTTP/HTTPS 服务（`rustls` + 持久化自签 Root CA `/__pureluker_ca.crt` 与局域网 IP 变更自动重签叶子证书）、端口占用自动顺延、局域网 `0.0.0.0` 共享、HTTP Basic 认证、IP 白名单、受控局域网 CORS 反代（`/__pureluker_cors`）、出站端点白名单守卫、上游 HTTP/SOCKS5 代理、界面缩放与自定义 User-Agent、200 条访问/错误日志抽屉、桌面托盘/开机自启/窗口状态记忆/便携模式（`portable.flag` 或 `--config-dir`），以及 Android 原生前台服务防休眠 WakeLock。
- **本地多用户工作区与安全模式** — 在**用户设置 → PureLuker 运行时与数据**一键开启原版 `/login` 登录页、隐身登录与按用户隔离目录；安全模式（`--safe-mode`、`?safe_mode=1` 或 180 秒内连续启动 5 次触发）自动备份 `settings.json` 并停用第三方扩展与自定义 CSS，支持一键恢复。
- **可选本地 AES-GCM 静态加密保险库** — 默认关闭；开启后采用 WebCrypto 信封加密（PBKDF2-SHA256 + 256-bit DEK + SHA-256 哈希键名），支持毫秒级改密重封装与空闲自动锁定；解锁后对所有扩展与标准快照保持 100% 透明兼容。


## 快速开始

- **网页直连（即开即用）** — 直接访问 [jiozhaoyue.github.io/PureLuker](https://jiozhaoyue.github.io/PureLuker/)。
- **下载成品（单体 HTML / 桌面 / 移动 / 浏览器扩展）** — 前往 [GitHub Releases](https://github.com/jiozhaoyue/PureLuker/releases) 下载。
- **Docker** — 使用仓库根目录 `docker-compose.yml` 执行 `docker compose up`，或直接拉取 `ghcr.io/jiozhaoyue/pureluker:latest`。
- **本地构建运行** — `git clone https://github.com/jiozhaoyue/PureLuker.git && cd PureLuker && ./start.sh`（Windows 运行 `Start.bat`）。

## 从 Luker 或 SillyTavern 迁移？

可通过 Luker 原生导入功能直接导入角色卡、世界书、预设与聊天记录，或在**用户设置 → PureLuker 运行时与数据**导入快照；同源部署场景下可直接点击「同源拉取 / 同源回灌」。**迁移前请先做好备份。**

## 相关资源

- 在线地址：<https://jiozhaoyue.github.io/PureLuker/>
- 中文文档：<https://jiozhaoyue.github.io/PureLuker/docs/>
- 版本发布：<https://github.com/jiozhaoyue/PureLuker/releases>
- 社区分发包：[packaging/README.md](./packaging/README.md)
- 兼容与产物矩阵：[docs/CompatibilityMatrix.md](./docs/CompatibilityMatrix.md)
- 零留存无状态中转网关（Cloudflare Worker）：[proxy/cloudflare-worker/README_cn.md](./proxy/cloudflare-worker/README_cn.md)
- 发版说明：[RELEASING_cn.md](./RELEASING_cn.md)
- 上游项目 Luker：<https://github.com/funnycups/Luker>
- 底层基础 SillyTavern：<https://github.com/SillyTavern/SillyTavern>

## 社区与反馈

- 问题反馈与功能建议：[GitHub Issues](https://github.com/jiozhaoyue/PureLuker/issues)

## 许可证与致谢

本项目采用 **AGPL-3.0-only** 许可证发布，详见 [LICENSE](./LICENSE) 与 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。

- 上游核心与界面来自 **[Luker](https://github.com/funnycups/Luker)**
- 底层基于 **[SillyTavern](https://github.com/SillyTavern/SillyTavern)**（Cohee、RossAscends、Wolfsblvt 及全体贡献者）

- [PureLuker 注入与补丁清单](docs/pl-injections.md)

## 油猴脚本全周期稳定 URL

- **预发布滚动通道 (`pre`)**: `https://github.com/jiozhaoyue/PureLuker/releases/download/pre/PureLuker.user.js`
- **正式发布通道 (`latest`)**: `https://github.com/jiozhaoyue/PureLuker/releases/latest/download/PureLuker.user.js`
- **VitePress 双语文档站**: `https://jiozhaoyue.github.io/PureLuker/docs/`
