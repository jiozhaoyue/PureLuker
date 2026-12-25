# PureLuker 移动端薄壳（Android & iOS）

[English](./README.md) | **简体中文**

基于 Capacitor 6 的移动端薄壳封装，与 Web、桌面端、VS Code、鸿蒙端共用同一份 `../../dist/web` 前端产物。
- **Android**：`android/src/main/java/io/github/jiozhaoyue/pureluker/LocalProxyPlugin.java` 基于原生 `HttpURLConnection` 透传 HTTP/SSE，绕过 WebView CORS。
- **iOS**：`ios/App/App/LocalProxyPlugin.swift` 基于原生 `URLSession`（`bytes(for:)`）透传 HTTP/SSE。
- 原生外壳零业务/Provider 代码。
