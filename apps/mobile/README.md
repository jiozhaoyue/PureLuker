# PureLuker Mobile Thin Shell (Android & iOS)

**English** | [简体中文](./README_cn.md)

Capacitor 6 thin-shell wrapper sharing the exact same `../../dist/web` frontend bundle as Web, Desktop, VS Code, and HarmonyOS.
- **Android**: `android/src/main/java/io/github/jiozhaoyue/pureluker/LocalProxyPlugin.java` uses `HttpURLConnection` for CORS-free HTTP/SSE forwarding.
- **iOS**: `ios/App/App/LocalProxyPlugin.swift` uses `URLSession` (`bytes(for:)`) for CORS-free HTTP/SSE forwarding.
- Zero provider/business logic lives in native mobile code.
