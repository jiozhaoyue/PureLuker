# PureLuker 零留存无状态中转网关（Cloudflare Workers）

[English](./README.md)

面向**所有纯前端无法直接直连场景**（浏览器 CORS 限制、受限 WebView 无法透传 `Authorization`、SSE 流式转发）的通用无状态 HTTPS/SSE 中转网关，不绑定任何特定平台。

## 零留存与零后端信息暴露设计

- **零持久化留存**：不绑定任何 KV / D1 / R2 / Durable Objects / Queues / Cache API；`wrangler.toml` 显式关闭 `observability.enabled = false` 与 `logpush = false`，代码零 `console.*` 日志，上游请求强制 `cf: { cacheEverything: false, cacheTtl: 0 }`。
- **纯内存流式直通**：请求与 SSE 响应流仅在瞬时内存直通，请求结束即由隔离区回收，不落盘、不缓存。
- **零后端信息输出**：
  - `GET /v1/health` 仅返回 **`204 No Content` 空体**（不暴露服务名、版本号、鉴权开关或白名单状态）。
  - 所有异常状态码（`400` / `403` / `404` / `413` / `500` / `502` / `503`）统一返回**零字节空体**，绝不透出错误详情、堆栈或细粒度探测枚举。
  - **响应头严格白名单**：仅放行 `content-type` 与 `retry-after`，彻底剥离上游 `server`、`x-powered-by`、`via`、`location`、`set-cookie`、`x-*` 等指纹头。
  - **安全响应头**：统一附加 `Cache-Control: no-store, no-cache, private, max-age=0`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`。
- **客户端隐私脱敏**：转发前自动剥离 `cf-*`、`x-forwarded-*`、`x-real-ip`、`true-client-ip`、`forwarded`、`cookie`、`origin`、`referer`，上游无法获取调用方真实 IP 与来源。

## 加密传输与端到端物理边界

1. **双段强制 TLS 加密**：客户端 ↔ Worker 走 Cloudflare HTTPS（TLS 1.3）；Worker ↔ 上游默认硬锁仅允许 `https://`（拒绝明文 `http://`，除非显式配置 `ALLOW_INSECURE_HTTP="true"`）。
2. **自有数据中转（真端到端加密）**：跨设备同步包、房间信令等自有数据在客户端以 WebCrypto `AES-256-GCM` 加密后传输，中转节点全程仅见密文。
3. **第三方 LLM API 中转（纯内存瞬时过手）**：OpenAI / Anthropic / Gemini 等第三方 API 仅接受标准 HTTPS JSON，不接受自定义密文封装，因此 HTTP 代理在转发瞬间必须在内存拆封外层 TLS 再加密发出。若需连公共中转内存过手也完全规避，请使用 PureLuker 桌面端 / 浏览器扩展直连，或 1 分钟内将本目录部署至你**自己的** Cloudflare 账号。
4. **本地存储加密**：浏览器端敏感凭据与聊天数据可按需套用客户端 WebCrypto `AES-256-GCM` 加密落盘，做到即使本地存盘也无明文。

## 协议与硬限制

- `GET /v1/health` → `204 No Content`（空体）
- `POST /v1/proxy` → JSON `{ url, method, headers, body, bodyBase64 }`，原生 SSE 流式透传
- 硬限制：单次请求体上限 `10 MiB`、上游超时 `120 s`、`redirect: "manual"`、内置 SSRF 防护（拦截 `localhost`、RFC1918 内网、IPv6 ULA、Link-Local、云元数据地址）。

## 自托管与访问控制

默认 **Fail-Closed（未配鉴权即拒收）**，仅在配置了 `PROXY_KEY` / `PURELUKER_PROXY_KEY`、`JWT_JWKS_URL` 或显式设置 `ALLOW_PUBLIC_RELAY = "true"` 时开放转发。

```bash
cd proxy/cloudflare-worker
# 可选：写入高熵静态密钥限制访问（勿写入源码）
wrangler secret put PROXY_KEY
wrangler deploy
```

生产自托管推荐硬化项：
- 绑定自定义域名并在 `wrangler.toml` 设置 `workers_dev = false`、`preview_urls = false`。
- 配置精确 `ALLOWED_ORIGIN` 与 `ALLOWED_HOSTS`（逗号分隔目标域名，支持 `*.example.com`）。
- 仓库已内置 `.github/workflows/deploy-worker.yml`，支持自动部署与传入 `rollback_version_id` 秒级回滚。
