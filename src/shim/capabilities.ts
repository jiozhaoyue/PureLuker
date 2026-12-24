export type CapabilityStatus = 'available' | 'bridge_or_backend' | 'backend_required' | 'degraded';

export interface CapabilityItem {
  id: string;
  label: string;
  labelZh: string;
  status: CapabilityStatus;
  routePrefixes: string[];
  reason: string;
  reasonZh: string;
  workaround?: string;
  workaroundZh?: string;
}

export const PURELUKER_CAPABILITIES: CapabilityItem[] = [
  {
    id: 'local-storage-crud',
    label: 'Characters, Chats, Groups, World Info, Presets, Themes, Quick Replies, Settings, Secrets, Avatars, Assets & UI Layout',
    labelZh: '角色卡 / 聊天 / 群聊 / 世界书 / 预设 / 主题 / 快速回复 / 设置 / 密钥 / 头像 / 资源 / 布局',
    status: 'available',
    routePrefixes: [
      '/api/bootstrap',
      '/api/settings',
      '/api/characters',
      '/api/chats',
      '/api/worldinfo',
      '/api/presets',
      '/api/groups',
      '/api/themes',
      '/api/quick-replies',
      '/api/backgrounds',
      '/api/avatars',
      '/api/assets',
      '/api/sprites',
      '/api/moving-ui',
      '/api/data-maid',
      '/api/trash',
      '/api/stats',
      '/api/secrets',
      '/api/resources/catalog',
    ],
    reason: 'Persisted locally in browser IndexedDB via Hono virtual routes (including patch, branch, merge, split, search, batch ops, cleanup, and trash).',
    reasonZh: '通过 Hono 虚拟路由与 IndexedDB 全本地持久化（含 patch、分支、合并、拆分、搜索、批量操作、巡检清理与回收站）。',
  },
  {
    id: 'builtin-plugin-state',
    label: 'Built-in Plugins State & Agent VFS + Browser Bash (Memory Graph, Card App, Workbench)',
    labelZh: '内置插件与自带 Agent 底座（记忆图、Card App、Workbench VFS 与浏览器虚拟 Bash）',
    status: 'available',
    routePrefixes: [
      '/api/state',
      '/api/chats/state',
      '/api/characters/state',
      '/api/presets/state',
      '/api/skills',
      '/api/ai/turns',
      '/api/ai/vfs/read',
      '/api/ai/vfs/write',
      '/api/ai/vfs/edit',
      '/api/ai/vfs/bash',
      '/api/ai/page/action',
    ],
    reason: 'Implemented directly over IndexedDB object stores plus lazy-loaded just-bash/browser (same pure-JS shell engine used upstream by Luker) and same-window page action dispatch.',
    reasonZh: '基于 IndexedDB 对象表全前端实现；Agent Bash 直接懒加载上游同款纯 JS 引擎 just-bash/browser（非 OS 子进程），页面动作走同窗口调度。',
  },
  {
    id: 'vector-local',
    label: 'Vector Store & Cosine Retrieval',
    labelZh: '向量存储与余弦检索',
    status: 'available',
    routePrefixes: ['/api/vector/'],
    reason: 'Vector insert, list, delete, purge, test, models, and cosine similarity queries run locally inside IndexedDB.',
    reasonZh: '向量写入、列表、删除、清空、状态探测与余弦相似度检索在浏览器 IndexedDB 内完成。',
  },
  {
    id: 'chat-generation',
    label: 'Chat Completions & SSE Streaming (Full Standard OpenAI Params)',
    labelZh: '对话生成与 SSE 流式传输（完整透传标准 OpenAI 参数）',
    status: 'bridge_or_backend',
    routePrefixes: ['/api/backends/chat-completions/generate', '/api/provider-request/send', '/api/generation/'],
    reason: 'Uses native OpenAI-compatible HTTP endpoints via direct CORS fetch, PT/PL v1 remote proxy, or Native ST/Luker backend mode, forwarding temperature, top_p, top_k, min_p, penalties, stop, seed, tools, response_format, and reasoning_effort.',
    reasonZh: '完全遵循 Luker/ST 原生标准接口，完整透传常用预设参数（温度/top_p/top_k/min_p/惩罚项/stop/seed/tools/response_format/reasoning_effort）。支持直连 CORS API、远程代理（PT/PL v1）或原生 ST/Luker 后端直连。',
    workaround: 'Configure a CORS-enabled OpenAI-compatible URL/API key, connect a PT/PL v1 proxy, or attach a native ST/Luker backend. Note: Chrome extensions such as ASB require real browser mode (not desktop/APK WebView).',
    workaroundZh: '填写任意标准 OpenAI 兼容 URL 与 API Key、连接 PT/PL v1 代理，或直连 ST/Luker 后端。提示：如需配合 AIStudioBridge（ASB）等浏览器扩展使用，必须在纯前端 + 真实浏览器中运行，桌面版与 APK 无效。',
  },
  {
    id: 'tokenizers',
    label: 'Token Counting / Encoding / Decoding',
    labelZh: 'Tokenizer 分词计数（近似估算）',
    status: 'degraded',
    routePrefixes: ['/api/tokenizers/'],
    reason: 'Pure static shell uses a lightweight estimator returning approximate: true until lazy WASM tokenizers are loaded.',
    reasonZh: '纯静态壳默认使用轻量字符估算并返回 approximate: true（上游 @agnai/web-tokenizers / js-tiktoken 为纯 JS/WASM，可按需懒加载）。',
    workaround: 'Switch to Native Backend mode (ST/Luker) for exact model-specific token counts.',
    workaroundZh: '切换到「原生后端直连 (ST/Luker)」模式可立即获精确分词。',
  },
  {
    id: 'ai-ws-bridge',
    label: 'Multi-Tab Server WebSocket Bridge (/api/ai/ws-bridge)',
    labelZh: '多标签页服务端 WebSocket 桥（/api/ai/ws-bridge）',
    status: 'backend_required',
    routePrefixes: ['/api/ai/ws-bridge'],
    reason: 'Browser tabs cannot bind a listening WebSocket server for cross-device RPC.',
    reasonZh: '浏览器沙箱无法监听 WebSocket 服务端端口供跨设备 RPC 接入。',
    workaround: 'Connect to a running Luker server in Native Backend mode.',
    workaroundZh: '跨设备协同需切换到「原生后端直连」连接完整 Luker 后端。',
  },
  {
    id: 'extensions-and-plugins',
    label: 'Server Extensions (git) & Node.js Server Plugins',
    labelZh: '服务端扩展安装（git）与 Node.js 服务端插件',
    status: 'backend_required',
    routePrefixes: [
      '/api/extensions/install',
      '/api/extensions/update',
      '/api/extensions/delete',
      '/api/extensions/move',
      '/api/extensions/version',
      '/api/extensions/branches',
      '/api/extensions/switch',
      '/api/plugins/',
    ],
    reason: 'Requires Node.js filesystem, dynamic server imports, and git CLI.',
    reasonZh: '依赖 Node.js 文件系统、服务端动态模块加载与 git 命令。',
    workaround: 'Use Native Backend mode against a full Luker server.',
    workaroundZh: '需要完整 Luker 服务端/桌面端。',
  },
  {
    id: 'sync-and-backups',
    label: 'Server Disk / Multi-User Auth & Scheduled Auto Backups',
    labelZh: '服务端磁盘同步 / 多用户鉴权 / 后台自动备份',
    status: 'backend_required',
    routePrefixes: ['/api/sync/', '/api/backups/', '/api/users/'],
    reason: 'Requires persistent server filesystem, server-held secrets, or multi-tenant session storage.',
    reasonZh: '依赖服务端磁盘持久化、多租户账号鉴权或后台调度任务。',
    workaround: 'Export/import data locally or connect to a full Luker server.',
    workaroundZh: '纯前端请定期导出备份，或连接完整 Luker 服务端。',
  },
  {
    id: 'media-and-search',
    label: 'No-CORS Scraping Search Proxy & Local Media Binaries (SD / TTS / STT / Translate / Horde / Files)',
    labelZh: '无 CORS 搜索爬虫代理与本地媒体二进制（SD / TTS / STT / 翻译 / Horde / 服务端文件）',
    status: 'backend_required',
    routePrefixes: [
      '/api/sd/',
      '/api/images/',
      '/api/image-metadata/',
      '/api/tts/',
      '/api/stt/',
      '/api/speech/',
      '/api/translate/',
      '/api/horde/',
      '/api/search/',
      '/api/files/',
      '/api/content/importURL',
      '/api/content/importUUID',
      '/api/presets/import-url',
      '/api/skills/import-from-url',
      '/api/debug/capture/node-heap',
      '/api/debug/capture/memory',
      '/api/debug/capture/artifact/',
      '/api/azure/',
      '/api/edge-tts/',
      '/api/text-to-speech/',
      '/api/tts',
      '/api/minimax/',
      '/api/volcengine/',
      '/api/novelai/',
      '/api/anthropic/caption-image',
      '/api/google/',
      '/api/openai/caption-image',
      '/api/openai/generate-image',
      '/api/openai/generate-video',
      '/api/openai/generate-voice',
      '/api/openai/chutes/',
      '/api/openai/custom/',
      '/api/openai/electronhub/',
      '/api/openai/nanogpt/',
      '/api/openai/siliconflow/',
      '/api/openai/workers-ai/',
      '/api/openrouter/',
      '/api/nanogpt/',
      '/api/extra/',
      '/api/caption',
      '/api/classify',
      '/api/image',
      '/api/modules',
      '/api/summarize',
      '/api/vector/rerank',
      '/api/tokenizers/remote/',
    ],
    reason: 'Requires local media binaries (ffmpeg/python), Node.js heap/memory profiling, or no-CORS server-side third-party API / HTML scraping proxies blocked by browser same-origin policy.',
    reasonZh: '受浏览器同源策略/CORS 限制（第三方无 CORS 生图/语音/抓网页/重排代理）或依赖本地二进制（ffmpeg/python）/Node.js 服务端进程能力。',
    workaround: 'Use Native Backend mode or CORS-enabled external search/media APIs.',
    workaroundZh: '使用原生后端直连模式，或支持 CORS 的外部 API（如自定义 CORS 搜索网关）。',
  },
  {
    id: 'non-openai-backend-proxies',
    label: 'Legacy Text-Completion / Kobold / Horde / Provider Multimodal Server Proxies',
    labelZh: '非 OpenAI 协议服务端中转（Text-Completion / Kobold / Horde / 各家多模态模型代理）',
    status: 'backend_required',
    routePrefixes: [
      '/api/backends/text-completions/',
      '/api/backends/kobold/',
      '/api/backends/koboldhorde/',
      '/api/backends/chat-completions/multimodal-models/',
    ],
    reason: 'Server-side proxy routes for legacy text-completion/Kobold backends and non-CORS provider model catalogs.',
    reasonZh: '旧版 Text-Completion / Kobold / Horde 与无 CORS 厂商多模态列表接口依赖服务端代理转发。',
    workaround: 'Use standard OpenAI-compatible Chat Completions directly, or switch to Native Backend mode.',
    workaroundZh: '直接使用标准 OpenAI 兼容 Chat Completions 接口，或切换至「原生后端直连 (ST/Luker)」模式。',
  },
];

export const READ_ONLY_EMPTY_ROUTES: Array<{ prefix: string; payload: unknown }> = [
  { prefix: '/api/extensions/discover', payload: [] },
  { prefix: '/api/extensions/list', payload: [] },
  { prefix: '/api/sync/v1/status', payload: { configured: false, enabled: false, available: false, backends: {}, errors: {}, pending: [], conflicts: [], notices: [] } },
  { prefix: '/api/sync/status', payload: { configured: false, enabled: false, available: false, backends: {}, errors: {}, pending: [], conflicts: [], notices: [] } },
  { prefix: '/api/skills/bundled-manifest', payload: { skills: [] } },
  { prefix: '/api/request-inspector/list', payload: [] },
  { prefix: '/api/card-app/', payload: { items: [] } },
  { prefix: '/api/users/announcements/me/list', payload: { items: [], readIds: [], multiUser: false } },
  { prefix: '/api/users/whats-new', payload: { show: false, items: [] } },
];

export function matchBackendRequiredCapability(pathname: string): CapabilityItem | null {
  for (const cap of PURELUKER_CAPABILITIES) {
    if (cap.status !== 'backend_required') continue;
    if (cap.routePrefixes.some((p) => pathname === p || pathname.startsWith(p))) {
      return cap;
    }
  }
  return null;
}

export function isReadOnlyMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m === 'GET' || m === 'HEAD' || m === 'OPTIONS';
}
