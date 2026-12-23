# PureLuker

纯前端、零 Node.js 后端的 `funnycups/Luker` 浏览器运行壳与自动化 CI 同步管线。

## 架构特点

- **仓库零上游源码**：本仓库不存放任何 `funnycups/Luker` 源代码，仅维护 `upstream.lock.json`、浏览器虚拟后端拦截层（`shim/`）、定制深色剪影图标（`assets/icons/`）与 GitHub Actions 同步构建管线。
- **契约门禁锁版本**：CI 每日探测 `funnycups/Luker@release` 并扫描全部 `/api/**` 路由；100% 匹配契约清单才自动升级 `upstream.lock.json` 并部署 GitHub Pages / 打包 MV3 扩展，出现新增未适配接口时自动建 Issue 告警且线上保持上一个稳定版。
- **双载体构建**：一次构建同时输出静态 Web（GitHub Pages / Cloudflare Pages）与离线可用 MV3 浏览器扩展（Chrome / Edge / Firefox）。
- **原生对接 `AIStudioBridge`**：支持零反代进程直接消费浏览器内 `aistudio.google.com` 登录态配额，也兼容直连任意 OpenAI / Gemini API。

## 本地验证与构建

```bash
npm run fetch-upstream
npm run verify
```

## 上游致谢与开源协议

- 上游项目：[funnycups/Luker](https://github.com/funnycups/Luker)（AGPL-3.0）
- 图标剪影造型灵感参考：[Lianues/PureTavern](https://github.com/Lianues/PureTavern)
- 本项目构建分发产物遵循 **AGPL-3.0-only** 许可证。
