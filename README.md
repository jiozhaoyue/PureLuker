# PureLuker

纯前端、零 Node.js 后端的 [`funnycups/Luker`](https://github.com/funnycups/Luker) 浏览器运行壳与全自动 CI 同步管线。

仓库内**不存一行 Luker 上游源码**，由 GitHub Actions 自动拉取上游、执行接口契约门禁、注入 IndexedDB 虚拟后端、替换深色剪影图标，并**同构编译导出**三套产物：

1. **静态 Web（PWA）**：直接部署到 GitHub Pages / Cloudflare Pages / Vercel / Netlify / Docker
2. **油猴脚本（`PureLuker.user.js`）**：桌面与手机油猴通用，在 `aistudio.google.com` 页内一键全屏热切 PureLuker
3. **MV3 浏览器扩展（`PureLuker-mv3.zip`）**：完整静态资源打进扩展包，离线可用，支持 Chrome / Edge / Firefox，与油猴共享同一份同构启动器代码

## 快速使用（零部署）

* **在线直开（桌面 & 手机 PWA）**：直接访问 [https://jiozhaoyue.github.io/PureLuker/](https://jiozhaoyue.github.io/PureLuker/)
* **油猴一键安装（自动更新）**：[PureLuker.user.js](https://github.com/jiozhaoyue/PureLuker/releases/download/latest/PureLuker.user.js)
* **MV3 离线扩展下载**：[PureLuker-mv3.zip](https://github.com/jiozhaoyue/PureLuker/releases/download/latest/PureLuker-mv3.zip)（解压后在浏览器扩展页开启「开发者模式」→「加载已解压的扩展程序」）

## 手机端怎么用（Android / iOS）

### 方案 A：PWA 桌面应用（最省事，全机型通用）

1. 用手机浏览器（Android Chrome / Edge / Firefox，iOS Safari）打开 [https://jiozhaoyue.github.io/PureLuker/](https://jiozhaoyue.github.io/PureLuker/)（或你自己部署的 Cloudflare Pages / Docker 地址）。
2. 点击浏览器菜单 → **添加到主屏幕**，即可像原生 App 一样全屏运行，角色卡/聊天记录/世界书全部保存在手机本地浏览器 IndexedDB 中。

### 方案 B：手机油猴 + AI Studio 免费配额（免反代进程）

1. **Android**：安装 Firefox Nightly / Edge Canary / Kiwi / Lemur，装上 Tampermonkey（篡改猴）。
2. **iOS**：在 Safari 安装 Stay 或 Userscripts 扩展。
3. 同时安装两个脚本：
   * [PureLuker.user.js](https://github.com/jiozhaoyue/PureLuker/releases/download/latest/PureLuker.user.js)
   * [AIStudioBridge.user.js](https://github.com/jiozhaoyue/AIStudioBridge/releases/download/latest/AIStudioBridge.user.js)
4. 手机浏览器打开 `https://aistudio.google.com/` 登录 Google 账号，点击右下角 **PureLuker** 悬浮按钮即可原地全屏切入酒馆，直接走当前浏览器登录态配额生成。

### 方案 C：需要服务端插件 / SQLite 的重度用户

如果必须在手机上运行 Node.js 服务端插件或本地 SQLite，请直接使用上游 `funnycups/Luker` 官方原生 Android APK / iOS IPA / HarmonyOS HAP。

## 全平台自部署教程

### 1. GitHub Pages（全免费，推荐 Fork 即用）

1. Fork 本仓库到你的 GitHub 账号。
2. 进入仓库 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
3. 切到 **Actions** 标签页，手动触发一次 **Deploy Pages, Userscript & MV3 Release**（或提交任意变更），约 1 分钟后即可通过 `https://<你的用户名>.github.io/PureLuker/` 访问，并自动在 Releases 生成你专属地址的 `PureLuker.user.js` 与 `PureLuker-mv3.zip`。

### 2. Cloudflare Pages（免费、国内访问更稳）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages → Create → Pages → Connect to Git**，选择你 Fork 的 `PureLuker` 仓库。
2. 构建配置填写：
   * **Build command**：`npm run fetch-upstream && npm run build`
   * **Build output directory**：`dist/web`
   * **Environment variable**：`NODE_VERSION=20`（可选填 `PURELUKER_PAGES_URL=https://你的域名/`，自动同步进生成的油猴脚本默认地址）
3. 点击 **Save and Deploy** 即可上线。

### 3. Vercel（Serverless 一键部署）

仓库根目录已内置 `vercel.json`：

1. 在 [Vercel](https://vercel.com/new) 导入你 Fork 的 `PureLuker` 仓库。
2. 保持默认读取 `vercel.json`（自动执行 `npm run fetch-upstream && npm run build` 并发布 `dist/web`），点击 **Deploy** 即可。

### 4. Netlify（Serverless 一键部署）

仓库根目录已内置 `netlify.toml`：

1. 在 [Netlify](https://app.netlify.com/start) 选择 **Import from Git** → 选中 `PureLuker` 仓库。
2. 自动识别 `netlify.toml`（构建命令 `npm run fetch-upstream && npm run build`，发布目录 `dist/web`），点击 **Deploy site**。

### 5. Docker / Docker Compose（NAS / VPS / 局域网手机访问）

仓库已内置多阶段 `Dockerfile`、`docker-compose.yml` 与 `nginx.conf`：

```bash
git clone https://github.com/jiozhaoyue/PureLuker.git
cd PureLuker
docker compose up -d --build
```

启动后访问 `http://<宿主机IP>:8080/`（局域网手机可直接打开并添加 PWA，或在油猴菜单「设置 PureLuker 部署地址」中填入你的自托管 URL）。

## 自动更新机制

* **上游 Luker 自动同步**：`.github/workflows/sync-upstream.yml` 每日 `03:00 UTC` 自动探测 `funnycups/Luker@release` 最新提交并执行 500+ 路由契约扫描：
  * **无未适配新接口**：自动更新 `upstream.lock.json` → 触发 `deploy.yml` 自动刷新 GitHub Pages 与滚动更新 Release（`PureLuker.user.js`、`PureLuker-mv3.zip`）。
  * **上游新增未适配接口**：线上稳留在上一个锁定的绿色版本，同时自动在仓库新建 Issue 列出精确新增路由清单，避免静默白屏。
* **油猴脚本自动更新**：`PureLuker.user.js` 内置 `@updateURL` 与 `@downloadURL` 指向 Release 固定直链，Tampermonkey / Violentmonkey / Stay 会按周期自动检查并拉取新版。
* **Cloudflare Pages / Vercel / Netlify 自动更新**：与你的 Git 仓库绑定后，每次 `sync-upstream.yml` 自动提交新的 `upstream.lock.json`，各平台会自动触发重新构建上线。
* **Docker 自动更新**：执行 `git pull && docker compose up -d --build` 即可拉取最新锁定版本重新出镜。

## 与 AIStudioBridge 配合使用

安装配套仓库 [`jiozhaoyue/AIStudioBridge`](https://github.com/jiozhaoyue/AIStudioBridge)（同构编译的油猴脚本或 MV3 扩展）后，在浏览器打开 `https://aistudio.google.com/`，无需本机反代进程、无需导出 Cookie，即可直接在 PureLuker 中消费当前浏览器的 AI Studio 配额。

## 本地开发与验证

```bash
npm run fetch-upstream
npm run verify
```

## 上游致谢与开源协议

* 上游项目：[funnycups/Luker](https://github.com/funnycups/Luker)（AGPL-3.0）
* 图标剪影角色造型灵感参考：[Lianues/PureTavern](https://github.com/Lianues/PureTavern)
* 本项目遵循 **AGPL-3.0-only** 许可证。
