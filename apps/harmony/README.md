# PureLuker HarmonyOS NEXT Thin Shell

**English** | [简体中文](./README_cn.md)

HarmonyOS NEXT (ArkTS Stage Model + ArkWeb) thin-shell wrapper sharing the exact same `dist/web` frontend bundle placed into `entry/src/main/resources/rawfile/web/`.
- `LocalBackendProxy.ets` bridges WebView `fetch`/SSE requests through HarmonyOS `@kit.NetworkKit` (`http.createHttp()`) with zero provider/business logic in ArkTS.
- Supports building unsigned `arm64-v8a` `.hap` via DevEco Studio CLI (`hvigorw`).
