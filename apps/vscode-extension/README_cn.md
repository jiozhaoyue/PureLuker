# PureLuker VS Code 扩展

[English](./README.md) | **简体中文**

PureLuker 的薄壳 VS Code Webview 封装：
- 在 VS Code Webview 面板内直接加载全端共享的 `dist/web` 前端构建产物。
- 在扩展宿主进程启动仅监听 `127.0.0.1`、带每次启动随机生成的 `X-PureLuker-Proxy-Key` 令牌的本地 HTTP/SSE 转发器，使上游 LLM 请求绕过 Webview CORS，外壳零业务/Provider 代码。

## 构建与打包（`.vsix`）

```bash
# 在仓库根目录执行
npm run build
cp -r dist/web apps/vscode-extension/media/web
cd apps/vscode-extension
npm install && npm run compile && npx @vscode/vsce package
```
