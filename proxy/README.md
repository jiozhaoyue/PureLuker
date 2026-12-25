# PureLuker Stateless CORS Proxy

**English** | [简体中文](./README_cn.md)

Minimal, zero-state HTTP/SSE forwarders for browser-hosted PureLuker (`dist/web` or Single-File HTML) when calling upstream LLM endpoints that do not expose browser CORS headers.

- **Zero persistence**: Never writes API keys, prompts, or chat logs to disk.
- **Unified v1 contract**:
  - `GET /v1/health` -> `200 {"ok":true,"service":"pureluker-cors-proxy","version":"1"}`
  - `POST /v1/proxy` -> JSON body `{ "url": "https://...", "method": "POST", "headers": {...}, "body": "..." }`
  - Optional shared key: set `PURELUKER_PROXY_KEY` and send `X-PureLuker-Proxy-Key` (or `Authorization: Bearer <key>`).
  - Full `text/event-stream` (SSE) streaming passthrough with flush-on-chunk.

## 1. Zero-Dependency Node.js (`proxy/node/server.mjs`)

```bash
PURELUKER_PROXY_KEY=change-me PORT=8787 node proxy/node/server.mjs
```

## 2. Single-File Go (`proxy/go/main.go`)

```bash
cd proxy/go
go build -o pureluker-proxy .
PURELUKER_PROXY_KEY=change-me PORT=8787 ./pureluker-proxy
```

## 3. Python FastAPI (`proxy/python/app.py`)

```bash
pip install -r proxy/python/requirements.txt
PURELUKER_PROXY_KEY=change-me uvicorn app:app --app-dir proxy/python --host 127.0.0.1 --port 8787
```
