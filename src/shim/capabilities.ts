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
    label: 'Characters, Chats, Groups, World Info, Presets, Themes, Quick Replies, Settings & Secrets',
    labelZh: '角色卡 / 聊天 / 群聊 / 世界书 / 预设 / 主题 / 快速回复 / 设置 / 密钥',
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
      '/api/stats',
      '/api/secrets',
      '/api/resources/catalog',
    ],
    reason: 'Persisted locally in browser IndexedDB via Hono virtual routes (including patch, branch, merge, split, search, batch ops).',
    reasonZh: '通过 Hono 虚拟路由与 IndexedDB 全本地持久化（含 patch、分支、合并、拆分、搜索、批量操作）。',
  },
  {
    id: 'builtin-plugin-state',
    label: 'Built-in Plugins State (Memory Graph, Card App, Workbench VFS & Turns)',
    labelZh: '内置插件状态（记忆图、Card App、Workbench 虚拟文件系统与回合）',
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
    ],
    reason: 'Implemented directly over IndexedDB object stores (state, chat_state, char_state, preset_state, skills, vfs, turns).',
    reasonZh: '基于 IndexedDB 对象表全前端实现（记忆图、角色/聊天/预设状态、Skills 与 VFS 文本读写）。',
  },
  {
    id: 'vector-local',
    label: 'Vector Store & Cosine Retrieval',
    labelZh: '向量存储与余弦检索',
    status: 'available',
    routePrefixes: ['/api/vector/'],
    reason: 'Vector insert, list, delete, purge, and cosine similarity queries run locally inside IndexedDB.',
    reasonZh: '向量写入、列表、删除、清空与余弦相似度检索在浏览器 IndexedDB 内完成。',
  },
  {
    id: 'chat-generation',
    label: 'Chat Completions & SSE Streaming',
    labelZh: '对话生成与 SSE 流式传输',
    status: 'bridge_or_backend',
    routePrefixes: ['/api/backends/chat-completions/generate', '/api/provider-request/send', '/api/generation/'],
    reason: 'Uses native OpenAI-compatible HTTP endpoints via direct CORS fetch (e.g. official Gemini/OpenAI API key), PT/PL v1 remote proxy, or Native ST/Luker backend mode.',
    reasonZh: '完全遵循 Luker/ST 原生标准接口：浏览器直连 CORS API（如官方 Gemini/OpenAI API Key）、远程代理（PT/PL v1）或原生 ST/Luker 后端直连。',
    workaround: 'Configure a CORS-enabled OpenAI-compatible URL/API key, connect a PT/PL v1 proxy, or attach a native ST/Luker backend.',
    workaroundZh: '填写任意标准 OpenAI 兼容 URL 与 API Key、连接 PT/PL v1 代理，或直连 ST/Luker 后端。',
  },
  {
    id: 'tokenizers',
    label: 'Token Counting / Encoding',
    labelZh: 'Tokenizer 精确分词计数',
    status: 'degraded',
    routePrefixes: ['/api/tokenizers/'],
    reason: 'Native Python/Node tokenizers are not bundled in the static shell; PureLuker uses a lightweight approximate estimator.',
    reasonZh: '纯静态壳未内置原生分词器，使用轻量字符估算并返回 approximate: true。',
    workaround: 'Switch to Native Backend mode (ST/Luker) for exact model-specific token counts.',
    workaroundZh: '切换到「原生后端直连 (ST/Luker)」模式可获精确分词。',
  },
  {
    id: 'ai-shell-exec',
    label: 'Workbench Shell Execution (/api/ai/vfs/bash) & WS Bridge',
    labelZh: 'Workbench Shell 执行（bash）与服务端 WS 桥',
    status: 'backend_required',
    routePrefixes: ['/api/ai/vfs/bash', '/api/ai/ws-bridge', '/api/ai/page/action'],
    reason: 'Browsers cannot spawn local OS shell processes.',
    reasonZh: '浏览器沙箱无法创建本地操作系统 Shell 子进程。',
    workaround: 'Connect to a running Luker server in Native Backend mode.',
    workaroundZh: '切换到「原生后端直连」连接完整 Luker 后端。',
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
      '/api/plugins/',
    ],
    reason: 'Requires Node.js filesystem, dynamic server imports, and git CLI.',
    reasonZh: '依赖 Node.js 文件系统、服务端动态模块加载与 git 命令。',
    workaround: 'Use Native Backend mode against a full Luker server.',
    workaroundZh: '需要完整 Luker 服务端/桌面端。',
  },
  {
    id: 'sync-and-backups',
    label: 'Server Disk / S3 / Multi-User Auth & Auto Backups',
    labelZh: '服务端磁盘同步 / S3 / 多用户鉴权 / 自动备份',
    status: 'backend_required',
    routePrefixes: ['/api/sync/', '/api/backups/', '/api/users/'],
    reason: 'Requires persistent server filesystem, server-held secrets, or multi-tenant session storage.',
    reasonZh: '依赖服务端磁盘持久化、多租户账号鉴权或后台调度任务。',
    workaround: 'Export/import data locally or connect to a full Luker server.',
    workaroundZh: '纯前端请定期导出备份，或连接完整 Luker 服务端。',
  },
  {
    id: 'media-and-search',
    label: 'Server-Side SD / Image / TTS / STT / Translation / Horde / Search Proxy',
    labelZh: '服务端生图 / TTS / STT / 翻译 / Horde / 搜索代理',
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
      '/api/assets/upload',
      '/api/avatars/upload',
    ],
    reason: 'Requires local media binaries (ffmpeg/python), server-side disk storage, or scraping proxies.',
    reasonZh: '依赖本地媒体二进制（ffmpeg/python）、服务端存储目录或无 CORS 搜索爬虫代理。',
    workaround: 'Use Native Backend mode or CORS-enabled external media APIs.',
    workaroundZh: '使用原生后端直连模式，或支持 CORS 的外部媒体 API。',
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
