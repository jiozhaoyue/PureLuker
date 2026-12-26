# PureLuker 通用无状态后端网关（Cloudflare Workers）

面向**所有纯前端无法直接完成的场景**（跨域 CORS、受限 WebView 无法传 `Authorization`、SSE 流式转发）的通用无状态网关，不绑定任何特定平台。

- 零依赖、零落盘、零日志（不存储 API Key、提示词或对话内容）。
- 协议：`GET /v1/health`、`POST /v1/proxy`（`{ url, method, headers, body, bodyBase64 }`），原生支持 SSE 流式透传。
- 内置 SSRF 防护（拦截 `localhost`、RFC1918 内网、IPv6 ULA、Link-Local、元数据地址）。
- 可选鉴权：`PROXY_KEY` / `PURELUKER_PROXY_KEY` 静态密钥，或通用 `JWT_JWKS_URL`（支持 ES256 / RS256 JWKS）。
- 部署与回滚：统一由 `.github/workflows/deploy-worker.yml` 执行，支持传入 `rollback_version_id` 秒级回滚。
