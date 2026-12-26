# PureLuker Zero-Retention Stateless Relay (Cloudflare Workers)

[简体中文](./README_cn.md)

A general-purpose, platform-agnostic stateless HTTPS/SSE relay for environments where direct browser requests are blocked (CORS restrictions, sandboxed WebViews stripping `Authorization`, or streaming SSE endpoints).

## Zero-Retention & Zero-Disclosure Guarantees

- **Zero persistence**: No KV, D1, R2, Durable Objects, Queues, or Cache API bindings. `observability.enabled = false` and `logpush = false` in `wrangler.toml`, zero `console.*` calls, and `cf: { cacheEverything: false, cacheTtl: 0 }` on every upstream fetch.
- **Streaming memory-only passthrough**: Request and response bodies flow directly through volatile V8 isolate memory and are released immediately when the request completes.
- **Zero backend disclosure**:
  - `GET /v1/health` returns `204 No Content` with an empty body (no service name, version, or auth flags).
  - All error statuses (`400`, `403`, `404`, `413`, `500`, `502`, `503`) return empty bodies with zero JSON details, error codes, or stack traces.
  - Strict response header allowlist: only `content-type` and `retry-after` are forwarded from upstream; `server`, `x-powered-by`, `via`, `location`, `set-cookie`, and `x-*` fingerprint headers are stripped.
  - Response security headers: `Cache-Control: no-store, no-cache, private, max-age=0`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`.
- **Client privacy scrubbing**: Strips `cf-*`, `x-forwarded-*`, `x-real-ip`, `true-client-ip`, `forwarded`, `cookie`, `origin`, and `referer` before forwarding so upstream servers do not see the caller IP or origin.

## Encryption & Physical Boundaries

1. **Dual-leg TLS encryption**: Client ↔ Worker runs over Cloudflare HTTPS (TLS 1.3). Worker ↔ upstream enforces `https://` only by default (plaintext `http://` is rejected unless `ALLOW_INSECURE_HTTP="true"` is explicitly set).
2. **User-owned sync/transfer payloads (true E2EE)**: Payloads encrypted client-side with WebCrypto `AES-256-GCM` before transit remain opaque ciphertext end-to-end across the relay.
3. **Third-party LLM APIs (memory-only transit)**: Standard LLM API providers (OpenAI, Anthropic, Gemini, etc.) require standard HTTPS JSON requests and do not accept custom client-encrypted envelopes; an HTTP relay must terminate TLS in volatile memory to forward the request. For zero third-party transit, use PureLuker Desktop/Browser Extension direct mode or self-host this Worker in your own Cloudflare account.
4. **Local client storage**: Sensitive keys or chats stored in browser storage can be wrapped with client-side WebCrypto `AES-256-GCM` so data at rest remains encrypted.

## Protocol & Limits

- `GET /v1/health` → `204 No Content` (empty body)
- `POST /v1/proxy` → JSON `{ url, method, headers, body, bodyBase64 }`, native SSE streaming passthrough
- Hard limits: `10 MiB` request body cap, `120 s` upstream timeout, `redirect: "manual"`, SSRF blocklist (`localhost`, RFC1918, IPv6 ULA, link-local, metadata endpoints).

## Self-Hosting & Access Control

The Worker is **fail-closed** unless either an auth mechanism (`PROXY_KEY` / `PURELUKER_PROXY_KEY` or `JWT_JWKS_URL`) or `ALLOW_PUBLIC_RELAY = "true"` is configured.

```bash
cd proxy/cloudflare-worker
# Optional: restrict access with a high-entropy secret key
wrangler secret put PROXY_KEY
wrangler deploy
```

Recommended production hardening in `wrangler.toml`:
- Bind a custom domain and set `workers_dev = false` and `preview_urls = false`.
- Configure `ALLOWED_ORIGIN` (exact frontend origin) and `ALLOWED_HOSTS` (comma-separated LLM API hostnames, supports `*.example.com`).
- Automated deployment & instant rollback via `.github/workflows/deploy-worker.yml` (pass `rollback_version_id` to roll back).
