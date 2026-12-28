---
layout: home
hero:
  name: PureLuker
  text: 纯前端、免后端静态 Web/PWA 与全平台薄壳
  tagline: 纯前端双核宿主壳（Luker ↔ SillyTavern），支持唯一宿主控制中心、本地 IndexedDB 持久化与任意后端连接
  actions:
    - theme: brand
      text: 内置扩展与注入说明
      link: /pl-injections
    - theme: alt
      text: GitHub Releases
      link: https://github.com/jiozhaoyue/PureLuker/releases
---

## 统一双核宿主架构

- 架构设计与全形态边界见 [统一双核宿主架构 RFC](/rfcs/unified-dual-engine-architecture)
- 契约与注入清单由 `contracts/architecture.json` 自动同步校验（`npm run check:docs-sync`）
