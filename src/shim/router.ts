import { Hono, type Context } from 'hono';
import { createStore, type StorageAdapter } from './store.js';
import { BridgeClient, type ChatCompletionPayload } from './bridge-client.js';
import {
  PURELUKER_CAPABILITIES,
  READ_ONLY_EMPTY_ROUTES,
  isReadOnlyMethod,
  matchBackendRequiredCapability,
} from './capabilities.js';
import type { GenerationTransportState } from './transport-state.js';

export interface VirtualRouterOptions {
  store?: StorageAdapter;
  bridge?: BridgeClient;
  transportState?: GenerationTransportState;
  versionInfo?: {
    pkgVersion: string;
    gitBranch: string;
    gitRevision: string;
    isLatest: boolean;
  };
}

async function parseBody<T = Record<string, unknown>>(c: Context): Promise<T> {
  const ct = c.req.header('content-type') || '';
  if (ct.includes('application/json')) {
    return (await c.req.json().catch(() => ({}))) as T;
  }
  const text = await c.req.text().catch(() => '');
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

export function createVirtualApp(options: VirtualRouterOptions = {}): Hono {
  const store = options.store ?? createStore();
  const bridge = options.bridge ?? new BridgeClient({ transportState: options.transportState });
  const versionInfo = options.versionInfo ?? {
    pkgVersion: '0.0.1',
    gitBranch: 'pureluker',
    gitRevision: 'hono-browser-shim',
    isLatest: true,
  };
  const activeControllers = new Map<string, AbortController>();

  const app = new Hono();

  // Core handshake
  app.get('/csrf-token', (c) => c.json({ token: 'pureluker-local-csrf-disabled' }));
  app.get('/version', (c) => c.json(versionInfo));

  // PureLuker capability & transport status
  app.get('/api/pureluker/capabilities', (c) =>
    c.json({
      version: '0.0.1',
      mode: options.transportState?.mode ?? 'frontend',
      remoteConnected: Boolean(options.transportState?.getConnectedRemote()),
      bridgeConnected: bridge.hasBridge(),
      capabilities: PURELUKER_CAPABILITIES,
    }),
  );

  // Bootstrap & Settings
  const handleBootstrap = async (c: Context) => {
    const [settings, characters, groups, themes, worldNames, presets] = await Promise.all([
      store.get<Record<string, unknown>>('kv', 'settings'),
      store.list('characters'),
      store.list('groups'),
      store.list('themes'),
      store.keys('worldinfo'),
      store.keys('presets'),
    ]);
    return c.json({
      settings: settings ?? {},
      characters: characters.map((e) => e.value),
      groups: groups.map((e) => e.value),
      themes: themes.map((e) => e.value),
      world_names: worldNames,
      presets,
      runtime: 'pureluker-hono-browser',
      mode: options.transportState?.mode ?? 'frontend',
      bridgeConnected: bridge.hasBridge(),
    });
  };
  app.all('/api/bootstrap', handleBootstrap);
  app.all('/api/bootstrap/metadata', async (c) => {
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    const secretState: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(secrets)) {
      if (v) secretState[k] = true;
    }
    return c.json({
      account: 'pureluker-local',
      enable_extensions: false,
      enable_extensions_auto_update: false,
      enable_accounts: false,
      request_compression: { enabled: false },
      secret_state: secretState,
    });
  });
  app.post('/api/ws-ticket', (c) =>
    c.json({ ticket: `pureluker_${Date.now().toString(36)}` }),
  );

  app.get('/api/settings/fields', async (c) => {
    const saved = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    const fields = Object.keys(saved).map((key) => ({ path: key, group: 'root' }));
    return c.json({
      groups: fields.length ? ['root'] : [],
      fields,
    });
  });
  app.get('/api/settings/group', async (c) => {
    const saved = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    return c.json(saved);
  });
  app.get('/api/settings/field', async (c) => {
    const fieldPath = c.req.query('path') || '';
    const saved = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    return c.json(fieldPath ? (saved[fieldPath] ?? null) : null);
  });
  app.get('/api/resources/catalog', async (c) => {
    const themes = (await store.list('themes')).map((e) => String((e.value as Record<string, unknown>)?.name || e.key));
    const worldNames = (await store.list('worldinfo')).map((e) => e.key);
    const quickReplies = (await store.list('quick_replies')).map((e) => e.key);
    return c.json({
      presets: {
        novel: [],
        openai: [],
        textgenerationwebui: [],
        kobold: [],
        instruct: [],
        context: [],
        sysprompt: [],
        reasoning: [],
      },
      worldInfo: { names: worldNames, items: [] },
      themes: { names: themes, builtin: [], user: themes },
      movingUI: [],
      quickReplies,
    });
  });

  app.all('/api/settings/get', async (c) => {
    const [settings, themes, worldNames, presets] = await Promise.all([
      store.get<Record<string, unknown>>('kv', 'settings'),
      store.list('themes'),
      store.keys('worldinfo'),
      store.keys('presets'),
    ]);
    return c.json({
      settings: JSON.stringify(settings ?? {}),
      themes: themes.map((e) => e.value),
      world_names: worldNames,
      openai_settings: presets,
      novelai_settings: [],
      koboldai_settings: [],
      textgenerationwebui_presets: [],
      instruct: [],
      context: [],
      sysprompt: [],
    });
  });

  app.post('/api/settings/save', async (c) => {
    const body = await parseBody(c);
    await store.set('kv', 'settings', body);
    return c.json({ result: 'ok' });
  });

  app.all('/api/settings/get-snapshots', async (c) => {
    const snaps = (await store.get<unknown[]>('kv', 'settings_snapshots')) ?? [];
    return c.json(snaps);
  });

  // Characters CRUD
  app.all('/api/characters/all', async (c) => {
    const items = await store.list('characters');
    return c.json(items.map((e) => e.value));
  });

  app.post('/api/characters/get', async (c) => {
    const body = await parseBody<{ avatar_url?: string; name?: string }>(c);
    const key = body.avatar_url || body.name;
    const item = key ? await store.get('characters', key) : undefined;
    return item ? c.json(item) : c.json({ error: 'Not found' }, 404);
  });

  const upsertCharacter = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = String(body.avatar_url || body.avatar || `${body.ch_name || body.name || 'character'}.png`);
    const prev = (await store.get<Record<string, unknown>>('characters', key)) ?? {};
    const merged = {
      ...prev,
      ...body,
      name: String(body.ch_name || body.name || prev.name || 'Unnamed'),
      avatar: key,
      date_last_chat: Date.now(),
    };
    await store.set('characters', key, merged);
    return c.text(key);
  };
  app.post('/api/characters/create', upsertCharacter);
  app.post('/api/characters/edit', upsertCharacter);
  app.post('/api/characters/merge-attributes', upsertCharacter);

  app.post('/api/characters/delete', async (c) => {
    const body = await parseBody<{ avatar_url?: string; avatar?: string }>(c);
    const key = body.avatar_url || body.avatar;
    if (key) await store.delete('characters', key);
    return c.json({ ok: true });
  });

  app.post('/api/characters/chats', async (c) => {
    const body = await parseBody<{ avatar_url?: string }>(c);
    const prefix = `${body.avatar_url || ''}::`;
    const all = await store.list<Array<{ send_date?: string }>>('chats');
    const matched = all
      .filter((e) => e.key.startsWith(prefix))
      .map((e) => ({
        file_name: e.key.slice(prefix.length),
        chat_items: Array.isArray(e.value) ? e.value.length : 0,
        last_mes:
          Array.isArray(e.value) && e.value.length ? e.value[e.value.length - 1]?.send_date || '' : '',
      }));
    return c.json(matched);
  });

  // Chats CRUD
  app.post('/api/chats/get', async (c) => {
    const body = await parseBody<{ avatar_url?: string; file_name?: string }>(c);
    const chatKey = `${body.avatar_url || 'default'}::${body.file_name || 'default'}`;
    return c.json((await store.get('chats', chatKey)) ?? []);
  });

  app.post('/api/chats/save', async (c) => {
    const body = await parseBody<{ avatar_url?: string; file_name?: string; chat?: unknown[] }>(c);
    const chatKey = `${body.avatar_url || 'default'}::${body.file_name || 'default'}`;
    await store.set('chats', chatKey, body.chat ?? []);
    return c.json({ result: 'ok' });
  });

  app.post('/api/chats/delete', async (c) => {
    const body = await parseBody<{ avatar_url?: string; chatfile?: string; file_name?: string }>(c);
    const chatKey = `${body.avatar_url || 'default'}::${body.chatfile || body.file_name || 'default'}`;
    await store.delete('chats', chatKey);
    return c.json({ ok: true });
  });

  // World Info CRUD
  app.post('/api/worldinfo/get', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    return c.json((body.name ? await store.get('worldinfo', body.name) : null) ?? { entries: {} });
  });
  app.post('/api/worldinfo/edit', async (c) => {
    const body = await parseBody<{ name?: string; data?: unknown }>(c);
    if (body.name) await store.set('worldinfo', body.name, body.data ?? { entries: {} });
    return c.json({ ok: true });
  });
  app.post('/api/worldinfo/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('worldinfo', body.name);
    return c.json({ ok: true });
  });

  // Presets & Groups
  app.post('/api/presets/save', async (c) => {
    const body = await parseBody<{ name?: string; preset?: unknown }>(c);
    if (body.name) await store.set('presets', body.name, body.preset ?? body);
    return c.json({ name: body.name ?? '' });
  });
  app.post('/api/presets/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('presets', body.name);
    return c.json({ ok: true });
  });

  app.all('/api/groups/all', async (c) => {
    return c.json((await store.list('groups')).map((e) => e.value));
  });
  const upsertGroup = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const id = String(body.id || `group_${Date.now()}`);
    const record = { ...body, id };
    await store.set('groups', id, record);
    return c.json(record);
  };
  app.post('/api/groups/create', upsertGroup);
  app.post('/api/groups/edit', upsertGroup);
  app.post('/api/groups/delete', async (c) => {
    const body = await parseBody<{ id?: string }>(c);
    if (body.id) await store.delete('groups', body.id);
    return c.json({ ok: true });
  });
  app.post('/api/groups/delete-atomic', async (c) => {
    const body = await parseBody<{ id?: string }>(c);
    if (body.id) await store.delete('groups', body.id);
    return c.json({ ok: true });
  });

  // Secrets
  const readSecrets = async (c: Context) => {
    const body = await parseBody<{ key?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) return c.json({ value: secrets[body.key] ?? '' });
    return c.json(Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, Boolean(v)])));
  };
  app.all('/api/secrets/read', readSecrets);
  app.all('/api/secrets/find', readSecrets);
  app.post('/api/secrets/write', async (c) => {
    const body = await parseBody<{ key?: string; value?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) secrets[body.key] = body.value ?? '';
    await store.set('secrets', 'all', secrets);
    return c.json({ ok: true });
  });
  app.post('/api/secrets/delete', async (c) => {
    const body = await parseBody<{ key?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) delete secrets[body.key];
    await store.set('secrets', 'all', secrets);
    return c.json({ ok: true });
  });

  // Themes / Quick Replies / Backgrounds / Health / Stats / Tokenizers
  app.all('/api/themes', async (c) => c.json((await store.list('themes')).map((e) => e.value)));
  app.all('/api/themes/get', async (c) => c.json((await store.list('themes')).map((e) => e.value)));
  app.post('/api/themes/save', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    await store.set('themes', body.name || 'custom', body);
    return c.json({ ok: true });
  });
  app.all('/api/quick-replies', async (c) => c.json((await store.list('quick_replies')).map((e) => e.value)));
  app.post('/api/quick-replies/save', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    await store.set('quick_replies', body.name || 'default', body);
    return c.json({ ok: true });
  });
  app.all('/api/backgrounds/all', async (c) =>
    c.json({ images: await store.keys('backgrounds'), config: {} }),
  );
  app.all('/api/storage/health', (c) =>
    c.json({
      ok: true,
      backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'memory',
      router: 'hono',
      mode: options.transportState?.mode ?? 'frontend',
      pureluker: true,
    }),
  );
  app.all('/api/system/update-check', (c) => c.json({ upToDate: true, managedBy: 'pureluker-ci' }));
  app.all('/api/stats/get', async (c) => c.json((await store.get('kv', 'stats')) ?? {}));
  app.post('/api/stats/update', async (c) => {
    await store.set('kv', 'stats', await parseBody(c));
    return c.json({ ok: true });
  });

  app.post('/api/tokenizers/:provider/encode', async (c) => {
    const body = await parseBody<{ text?: string }>(c);
    const count = Math.ceil(String(body.text || '').length / 3.5);
    return c.json({ ids: Array.from({ length: count }, (_, i) => i + 1), count, approximate: true });
  });
  app.post('/api/tokenizers/:provider/count', async (c) => {
    const body = await parseBody<{ text?: string }>(c);
    return c.json({ count: Math.ceil(String(body.text || '').length / 3.5), approximate: true });
  });

  // Chat completion generation -> Remote Backend Proxy / AIStudioBridge / direct fetch
  const handleGenerate = async (c: Context) => {
    const body = await parseBody<ChatCompletionPayload>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    const genId = body.generation_id || `gen_${Date.now()}`;
    const controller = new AbortController();
    activeControllers.set(genId, controller);
    c.req.raw.signal?.addEventListener('abort', () => controller.abort(), { once: true });
    try {
      return await bridge.generateChatCompletion(body, { signal: controller.signal, secrets });
    } finally {
      activeControllers.delete(genId);
    }
  };
  app.post('/api/backends/chat-completions/generate', handleGenerate);
  app.post('/api/provider-request/send', handleGenerate);

  app.post('/api/generation/:id/abort', (c) => {
    const genId = c.req.param('id');
    const ctrl = activeControllers.get(genId);
    if (ctrl) {
      ctrl.abort();
      activeControllers.delete(genId);
    }
    return c.json({ aborted: Boolean(ctrl) });
  });

  // Safe empty responses for read-only discovery endpoints so UI cold-starts without console errors
  for (const entry of READ_ONLY_EMPTY_ROUTES) {
    app.all(entry.prefix, (c) => c.json(entry.payload));
  }

  // Graceful handling for backend-required endpoints:
  // - Read-only calls return clean disabled metadata (no startup crash)
  // - Mutating/action calls return 501 Not Implemented with structured metadata (no fake success!)
  app.all('/api/*', (c) => {
    const reqPath = c.req.path;
    const matched = matchBackendRequiredCapability(reqPath);
    if (matched && !isReadOnlyMethod(c.req.method)) {
      return c.json(
        {
          error: matched.reason,
          code: 'PURELUKER_BACKEND_REQUIRED',
          feature: matched.id,
          label: matched.label,
          route: reqPath,
          docsUrl: './docs/#unavailable-features',
          mode: options.transportState?.mode ?? 'frontend',
        },
        501,
      );
    }
    return c.json({
      purelukerDegraded: true,
      available: false,
      route: reqPath,
      feature: matched?.id ?? 'node-server-only',
      reason: matched?.reason ?? 'Endpoint requires a Node.js backend server and is not available in pure frontend mode.',
      docsUrl: './docs/#unavailable-features',
    });
  });

  return app;
}

export function canHandlePath(pathname: string): boolean {
  return pathname === '/csrf-token' || pathname === '/version' || pathname.startsWith('/api/');
}
