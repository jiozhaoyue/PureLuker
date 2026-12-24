export type CapabilityStatus = 'available' | 'bridge_or_backend' | 'backend_required' | 'degraded';

export interface CapabilityItem {
  id: string;
  label: string;
  status: CapabilityStatus;
  routePrefixes: string[];
  reason: string;
  workaround?: string;
}

export const PURELUKER_CAPABILITIES: CapabilityItem[] = [
  {
    id: 'local-storage',
    label: 'Characters, Chats, World Info, Presets, Groups, Settings',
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
      '/api/stats',
      '/api/secrets',
    ],
    reason: 'Stored locally in browser IndexedDB via Hono + idb.',
  },
  {
    id: 'chat-generation',
    label: 'Chat Completions & Streaming (SSE)',
    status: 'bridge_or_backend',
    routePrefixes: ['/api/backends/chat-completions/generate', '/api/provider-request/send', '/api/generation/'],
    reason: 'Runs via browser direct fetch (CORS-enabled APIs), AIStudioBridge cross-tab relay, or configured Remote Backend Proxy.',
    workaround: 'Configure a CORS-enabled API key, install AIStudioBridge, or connect a Remote Backend in Connection Manager.',
  },
  {
    id: 'tokenizers',
    label: 'Token Counting / Encoding',
    status: 'degraded',
    routePrefixes: ['/api/tokenizers/'],
    reason: 'Native Python/Node tokenizer packages are unavailable in browser-only mode; PureLuker uses a lightweight approximate estimator.',
    workaround: 'Connect a Remote Backend or use the full Luker server for exact model-specific token counts.',
  },
  {
    id: 'extensions-server',
    label: 'Server-Side Extension Install / Update / Git Operations',
    status: 'backend_required',
    routePrefixes: [
      '/api/extensions/install',
      '/api/extensions/update',
      '/api/extensions/delete',
      '/api/extensions/move',
      '/api/extensions/version',
      '/api/extensions/branches',
    ],
    reason: 'Requires Node.js filesystem and git access to install or modify server-hosted extensions.',
    workaround: 'Use the full Luker desktop/server runtime for server-side extension management.',
  },
  {
    id: 'sync-and-sqlite',
    label: 'Cloud/Disk Sync, SQLite Memory Graph & Multi-Agent Runtime',
    status: 'backend_required',
    routePrefixes: ['/api/sync/', '/api/backups/', '/api/vector/', '/api/memory/', '/api/agents/'],
    reason: 'Requires persistent server filesystem, SQLite database, or background Node.js workers.',
    workaround: 'Export/import data manually in frontend mode, or run the full Luker server.',
  },
  {
    id: 'local-media-pipelines',
    label: 'Local Media Generation / TTS / STT / File Upload Processing',
    status: 'backend_required',
    routePrefixes: ['/api/sd/', '/api/images/', '/api/tts/', '/api/stt/', '/api/speech/', '/api/assets/upload', '/api/files/'],
    reason: 'Requires local backend HTTP proxying, ffmpeg/python binaries, or server disk storage.',
    workaround: 'Use browser-compatible external APIs or the full Luker server.',
  },
];

export const READ_ONLY_EMPTY_ROUTES: Array<{ prefix: string; payload: unknown }> = [
  { prefix: '/api/extensions/discover', payload: [] },
  { prefix: '/api/extensions/list', payload: [] },
  { prefix: '/api/sync/v1/status', payload: { configured: false, enabled: false, available: false, backends: {}, errors: {}, pending: [], conflicts: [], notices: [] } },
  { prefix: '/api/sync/status', payload: { configured: false, enabled: false, available: false, backends: {}, errors: {}, pending: [], conflicts: [], notices: [] } },
  { prefix: '/api/skills/bundled-manifest', payload: { skills: [] } },
  { prefix: '/api/state/list', payload: [] },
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
