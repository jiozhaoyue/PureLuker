# PureLuker VS Code Extension

**English** | [简体中文](./README_cn.md)

Thin-shell VS Code Webview wrapper for PureLuker:
- Serves the shared `dist/web` frontend bundle inside a VS Code Webview panel.
- Starts a loopback (`127.0.0.1`) HTTP/SSE forwarder authenticated by a per-session random `X-PureLuker-Proxy-Key` so upstream LLM requests bypass Webview CORS without embedding any provider/business logic in the extension host.

## Build & Package (`.vsix`)

```bash
# From repo root
npm run build
cp -r dist/web apps/vscode-extension/media/web
cd apps/vscode-extension
npm install && npm run compile && npx @vscode/vsce package
```
