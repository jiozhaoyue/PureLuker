# PureLuker

[English](./README.md) | **简体中文**

> **纯前端、免后端**的 [`funnycups/Luker`](https://github.com/funnycups/Luker) 静态 Web/PWA、全量动态单体 HTML 与全平台薄壳（桌面 Tauri / VS Code / Android / iOS / 鸿蒙 HarmonyOS NEXT）。仓库零上游源码、零 `dist/` 产物，AGPL-3.0-only。
>
> Pure frontend, backend-free static **Web/PWA, Full Single-File HTML, and thin multi-platform shell** for [`funnycups/Luker`](https://github.com/funnycups/Luker).

> **重要提醒（浏览器扩展 必读）**
> 如需配合 **[第三方浏览器扩展](https://github.com/jiozhaoyue/browser extensions)** 或其他 Chrome/Edge 扩展使用，**必须通过真实浏览器运行纯前端版**（本地静态服 / Docker 静态版 / HTTP 单体 HTML / GitHub Pages / Cloudflare Pages）。桌面版与移动端 WebView 无法安装浏览器扩展。

- **在线 Web 版**: https://jiozhaoyue.github.io/PureLuker/
- **文档站**: https://jiozhaoyue.github.io/PureLuker/docs/index_cn.html ([English Docs](https://jiozhaoyue.github.io/PureLuker/docs/))
- **Release 下载（正式版 / 预览版）**: https://github.com/jiozhaoyue/PureLuker/releases
- **Docker 镜像**: `ghcr.io/jiozhaoyue/pureluker`（`:latest`、`:rc`/`:beta`/`:alpha`、`:dev`）
- **发版规则**: [RELEASING_cn.md](./RELEASING_cn.md) | [RELEASING.md](./RELEASING.md)
- **社区分发清单**: [packaging/README.md](./packaging/README.md)（npm / Open VSX / VS Code Marketplace / AUR / Homebrew / Scoop / WinGet / AltStore / Obtainium）
- **宿主契约**: [docs/FrontendHostContract.md](./docs/FrontendHostContract.md)
- **演进计划**: [PLAN.md](./PLAN.md)

## 快速开始

### Linux / macOS
```bash
git clone https://github.com/jiozhaoyue/PureLuker.git
cd PureLuker
./start.sh               # 首次自动安装依赖、拉取上游 Luker、构建并启动 http://127.0.0.1:8080/
./UpdateAndStart.sh      # 一键更新源码 + 重构 + 启动
```

### Windows
```bat
Start.bat
UpdateAndStart.bat
```

### 全量动态单体 HTML（纯 CI、零剔除、零手动映射表）
```bash
npm run build
npm run build:singlefile # 动态遍历 dist/web 全量打包输出 dist/PureLuker-<ver>-singlefile.html
```
直接丢进任意 HTTP/HTTPS 静态服务器即可运行；内置前端扩展、CORS 第三方前端 JS 扩展及浏览器扩展（如 ASB）均正常工作。

### 极简无状态 CORS 远程代理（`proxy/`）
遇到未开放 CORS 的中转站时，一行命令启动零依赖 Node.js 或单文件 Go 转发器（不落盘任何密钥或对话）：
```bash
PURELUKER_PROXY_KEY="你的随机密钥" node proxy/node/server.mjs
# 或
PURELUKER_PROXY_KEY="你的随机密钥" go run proxy/go/main.go
```

## 四种标准传输模式
1. **纯前端直连（默认）**：本地 IndexedDB 存储 + 标准 `/v1/chat/completions` CORS 直连。
2. **远程代理（`PT/PL v1`）**：带访问 Key 的无状态 HTTP/SSE 转发（`GET /v1/health`、`POST /v1/proxy`）。
3. **原生后端（`ST / Luker`）**：将 `/api/*` 透传给已有 SillyTavern/Luker 服务端。
4. **同源宿主寄生（`host`）**：在现有宿主注入 `pure-shim.js`，支持零拦截直通与一键 `host-sync` 迁移。

## 产物完整性校验与 SLSA 构建溯源
每次 Release 均提供 `SHA256SUMS.txt` 与 GitHub SLSA 构建来源证明（`actions/attest-build-provenance@v2`）：

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
gh attestation verify PureLuker-<ver>-web.zip --repo jiozhaoyue/PureLuker
gh attestation verify PureLuker-<ver>-singlefile.html --repo jiozhaoyue/PureLuker
```

## 开源协议
`AGPL-3.0-only`（与上游 `funnycups/Luker` 保持一致）。完整未修改 GNU AGPLv3 正文见 [LICENSE](./LICENSE)，上游署名、锁定 commit 与源码提供说明见 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。
