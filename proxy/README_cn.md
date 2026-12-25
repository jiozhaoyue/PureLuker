# PureLuker 极简无状态 CORS 代理

[English](./README.md) | **简体中文**

为纯浏览器版 PureLuker（`dist/web` 或单体 HTML）提供的无状态 HTTP/SSE 转发器，用于访问未开放浏览器 CORS 响应头的上游 LLM 接口。

- **零落盘**：不存储任何 API Key、提示词或对话记录。
- **统一 v1 协议**：
  - `GET /v1/health` -> `200 {"ok":true,"service":"pureluker-cors-proxy","version":"1"}`
  - `POST /v1/proxy` -> JSON 请求体 `{ "url": "https://...", "method": "POST", "headers": {...}, "body": "..." }`
  - 可选鉴权密钥：设置环境变量 `PURELUKER_PROXY_KEY`，请求头携带 `X-PureLuker-Proxy-Key`（或 `Authorization: Bearer <key>`）。
  - 原生支持 `text/event-stream`（SSE）逐块流式透传。

## 1. 零依赖 Node.js（`proxy/node/server.mjs`）

```bash
PURELUKER_PROXY_KEY=change-me PORT=8787 node proxy/node/server.mjs
```

## 2. 单文件 Go（`proxy/go/main.go`）

```bash
cd proxy/go
go build -o pureluker-proxy .
PURELUKER_PROXY_KEY=change-me PORT=8787 ./pureluker-proxy
```

## 3. Python FastAPI（`proxy/python/app.py`）

```bash
pip install -r proxy/python/requirements.txt
PURELUKER_PROXY_KEY=change-me uvicorn app:app --app-dir proxy/python --host 127.0.0.1 --port 8787
```
