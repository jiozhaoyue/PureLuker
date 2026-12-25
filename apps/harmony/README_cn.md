# PureLuker 鸿蒙（HarmonyOS NEXT）薄壳

[English](./README.md) | **简体中文**

基于 HarmonyOS NEXT（ArkTS Stage 模型 + ArkWeb）的薄壳封装，将全端共享的 `dist/web` 产物打入 `entry/src/main/resources/rawfile/web/`。
- `LocalBackendProxy.ets` 通过鸿蒙 `@kit.NetworkKit`（`http.createHttp()`）为 ArkWeb 提供免 CORS 的 HTTP/SSE 转发，ArkTS 侧零业务/Provider 代码。
- 支持通过 DevEco 命令行工具链（`hvigorw`）构建未签名 `arm64-v8a` `.hap`。
