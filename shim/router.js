import { createStore } from './idb-store.js';
import { BridgeClient } from './bridge-client.js';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function textResponse(text, status = 200, contentType = 'text/plain; charset=utf-8') {
  return new Response(text, {
    status,
    headers: { 'Content-Type': contentType },
  });
}

async function readJsonBody(init) {
  if (!init || init.body == null) return {};
  if (typeof init.body === 'string') {
    try {
      return JSON.parse(init.body);
    } catch {
      return {};
    }
  }
  if (init.body instanceof URLSearchParams) {
    return Object.fromEntries(init.body.entries());
  }
  if (typeof FormData !== 'undefined' && init.body instanceof FormData) {
    const out = {};
    for (const [k, v] of init.body.entries()) out[k] = v;
    return out;
  }
  return {};
}

export class VirtualRouter {
  constructor(options = {}) {
    this.store = options.store || createStore();
    this.bridge = options.bridge || new BridgeClient();
    this.versionInfo = options.versionInfo || {
      pkgVersion: '2.10.0-pureluker',
      gitBranch: 'pureluker',
      gitRevision: 'browser-shim',
      isLatest: true,
    };
    this.activeControllers = new Map();
  }

  canHandle(pathname) {
    return (
      pathname === '/csrf-token' ||
      pathname === '/version' ||
      pathname.startsWith('/api/')
    );
  }

  async handle(urlString, init = {}) {
    const url = new URL(urlString, 'https://pureluker.local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = (init.method || 'GET').toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? {} : await readJsonBody(init);

    // Core handshake endpoints
    if (path === '/csrf-token') {
      return jsonResponse({ token: 'pureluker-local-csrf-disabled' });
    }
    if (path === '/version') {
      return jsonResponse(this.versionInfo);
    }

    // Bootstrap & Settings
    if (path === '/api/bootstrap' || path === '/api/bootstrap/metadata') {
      const settings = (await this.store.get('kv', 'settings')) || {};
      const characters = (await this.store.list('characters')).map((e) => e.value);
      const groups = (await this.store.list('groups')).map((e) => e.value);
      const themes = (await this.store.list('themes')).map((e) => e.value);
      return jsonResponse({
        settings,
        characters,
        groups,
        themes,
        world_names: await this.store.keys('worldinfo'),
        presets: await this.store.keys('presets'),
        runtime: 'pureluker-browser',
        bridgeConnected: this.bridge.hasBridge(),
      });
    }

    if (path === '/api/settings/get') {
      const settings = (await this.store.get('kv', 'settings')) || {};
      const themes = (await this.store.list('themes')).map((e) => e.value);
      const presets = await this.store.keys('presets');
      return jsonResponse({
        settings: JSON.stringify(settings),
        themes,
        world_names: await this.store.keys('worldinfo'),
        openai_settings: presets,
        novelai_settings: [],
        koboldai_settings: [],
        textgenerationwebui_presets: [],
        instruct: [],
        context: [],
        sysprompt: [],
      });
    }

    if (path === '/api/settings/save') {
      await this.store.set('kv', 'settings', body);
      return jsonResponse({ result: 'ok' });
    }

    if (path === '/api/settings/get-snapshots') {
      const snaps = (await this.store.get('kv', 'settings_snapshots')) || [];
      return jsonResponse(snaps);
    }

    // Characters CRUD
    if (path === '/api/characters/all') {
      const items = (await this.store.list('characters')).map((e) => e.value);
      return jsonResponse(items);
    }
    if (path === '/api/characters/get') {
      const key = body.avatar_url || body.name;
      const item = key ? await this.store.get('characters', key) : null;
      return item ? jsonResponse(item) : jsonResponse({ error: 'Not found' }, 404);
    }
    if (path === '/api/characters/create' || path === '/api/characters/edit' || path === '/api/characters/merge-attributes') {
      const key = body.avatar_url || body.avatar || `${body.ch_name || body.name || 'character'}.png`;
      const prev = (await this.store.get('characters', key)) || {};
      const merged = {
        ...prev,
        ...body,
        name: body.ch_name || body.name || prev.name || 'Unnamed',
        avatar: key,
        date_last_chat: Date.now(),
      };
      await this.store.set('characters', key, merged);
      return textResponse(key);
    }
    if (path === '/api/characters/delete') {
      const key = body.avatar_url || body.avatar;
      if (key) await this.store.delete('characters', key);
      return jsonResponse({ ok: true });
    }

    // Chats CRUD
    if (path === '/api/chats/get') {
      const chatKey = `${body.avatar_url || 'default'}::${body.file_name || 'default'}`;
      const chat = (await this.store.get('chats', chatKey)) || [];
      return jsonResponse(chat);
    }
    if (path === '/api/chats/save') {
      const chatKey = `${body.avatar_url || 'default'}::${body.file_name || 'default'}`;
      await this.store.set('chats', chatKey, body.chat || []);
      return jsonResponse({ result: 'ok' });
    }
    if (path === '/api/chats/delete') {
      const chatKey = `${body.avatar_url || 'default'}::${body.chatfile || body.file_name || 'default'}`;
      await this.store.delete('chats', chatKey);
      return jsonResponse({ ok: true });
    }
    if (path === '/api/characters/chats') {
      const prefix = `${body.avatar_url || ''}::`;
      const all = await this.store.list('chats');
      const matched = all
        .filter((e) => e.key.startsWith(prefix))
        .map((e) => ({
          file_name: e.key.slice(prefix.length),
          chat_items: Array.isArray(e.value) ? e.value.length : 0,
          last_mes: Array.isArray(e.value) && e.value.length ? e.value[e.value.length - 1]?.send_date || '' : '',
        }));
      return jsonResponse(matched);
    }

    // World Info CRUD
    if (path === '/api/worldinfo/get') {
      const wi = (await this.store.get('worldinfo', body.name)) || { entries: {} };
      return jsonResponse(wi);
    }
    if (path === '/api/worldinfo/edit') {
      await this.store.set('worldinfo', body.name, body.data || { entries: {} });
      return jsonResponse({ ok: true });
    }
    if (path === '/api/worldinfo/delete') {
      await this.store.delete('worldinfo', body.name);
      return jsonResponse({ ok: true });
    }

    // Presets CRUD
    if (path === '/api/presets/save') {
      await this.store.set('presets', body.name, body.preset || body);
      return jsonResponse({ name: body.name });
    }
    if (path === '/api/presets/delete') {
      await this.store.delete('presets', body.name);
      return jsonResponse({ ok: true });
    }

    // Groups CRUD
    if (path === '/api/groups/all') {
      return jsonResponse((await this.store.list('groups')).map((e) => e.value));
    }
    if (path === '/api/groups/create' || path === '/api/groups/edit') {
      const id = body.id || `group_${Date.now()}`;
      const record = { ...body, id };
      await this.store.set('groups', id, record);
      return jsonResponse(record);
    }
    if (path === '/api/groups/delete' || path === '/api/groups/delete-atomic') {
      if (body.id) await this.store.delete('groups', body.id);
      return jsonResponse({ ok: true });
    }

    // Secrets (stored locally in browser IndexedDB)
    if (path === '/api/secrets/read' || path === '/api/secrets/find') {
      const secrets = (await this.store.get('secrets', 'all')) || {};
      if (body.key) return jsonResponse({ value: secrets[body.key] || '' });
      const redacted = Object.fromEntries(
        Object.entries(secrets).map(([k, v]) => [k, Boolean(v)]),
      );
      return jsonResponse(redacted);
    }
    if (path === '/api/secrets/write') {
      const secrets = (await this.store.get('secrets', 'all')) || {};
      if (body.key) secrets[body.key] = body.value ?? '';
      await this.store.set('secrets', 'all', secrets);
      return jsonResponse({ ok: true });
    }
    if (path === '/api/secrets/delete') {
      const secrets = (await this.store.get('secrets', 'all')) || {};
      if (body.key) delete secrets[body.key];
      await this.store.set('secrets', 'all', secrets);
      return jsonResponse({ ok: true });
    }

    // Themes / Quick Replies / Backgrounds / Skills / State
    if (path === '/api/themes' || path === '/api/themes/get') {
      return jsonResponse((await this.store.list('themes')).map((e) => e.value));
    }
    if (path === '/api/themes/save') {
      await this.store.set('themes', body.name || 'custom', body);
      return jsonResponse({ ok: true });
    }
    if (path === '/api/quick-replies') {
      return jsonResponse((await this.store.list('quick_replies')).map((e) => e.value));
    }
    if (path === '/api/quick-replies/save') {
      await this.store.set('quick_replies', body.name || 'default', body);
      return jsonResponse({ ok: true });
    }
    if (path === '/api/backgrounds/all') {
      return jsonResponse({
        images: (await this.store.list('backgrounds')).map((e) => e.key),
        config: {},
      });
    }
    if (path === '/api/skills/bundled-manifest') {
      return jsonResponse({ skills: [] });
    }
    if (path === '/api/state/get') {
      return jsonResponse((await this.store.get('kv', `state:${body.key || 'default'}`)) || {});
    }
    if (path === '/api/state/list') {
      return jsonResponse([]);
    }
    if (path === '/api/storage/health') {
      return jsonResponse({
        ok: true,
        backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'memory',
        pureluker: true,
      });
    }
    if (path === '/api/system/update-check') {
      return jsonResponse({ upToDate: true, managedBy: 'pureluker-ci' });
    }
    if (path === '/api/stats/get') {
      return jsonResponse((await this.store.get('kv', 'stats')) || {});
    }
    if (path === '/api/stats/update') {
      await this.store.set('kv', 'stats', body);
      return jsonResponse({ ok: true });
    }

    // Tokenizers (fast browser approximation so UI counters never stall)
    if (path.startsWith('/api/tokenizers/') && path.endsWith('/encode')) {
      const text = String(body.text || '');
      const count = Math.ceil(text.length / 3.5);
      const ids = Array.from({ length: count }, (_, i) => i + 1);
      return jsonResponse({ ids, count });
    }
    if (path.startsWith('/api/tokenizers/') && path.endsWith('/count')) {
      const text = String(body.text || '');
      return jsonResponse({ count: Math.ceil(text.length / 3.5) });
    }

    // Chat Completion generation -> AIStudioBridge or Direct Fetch
    if (path === '/api/backends/chat-completions/generate' || path === '/api/provider-request/send') {
      const secrets = (await this.store.get('secrets', 'all')) || {};
      const genId = body.generation_id || `gen_${Date.now()}`;
      const controller = new AbortController();
      this.activeControllers.set(genId, controller);
      if (init.signal) {
        init.signal.addEventListener('abort', () => controller.abort(), { once: true });
      }
      try {
        return await this.bridge.generateChatCompletion(body, {
          signal: controller.signal,
          secrets,
        });
      } finally {
        this.activeControllers.delete(genId);
      }
    }

    if (path.startsWith('/api/generation/') && path.endsWith('/abort')) {
      const genId = path.split('/')[3];
      const ctrl = this.activeControllers.get(genId);
      if (ctrl) {
        ctrl.abort();
        this.activeControllers.delete(genId);
      }
      return jsonResponse({ aborted: Boolean(ctrl) });
    }

    // Graceful browser degradation for Node-only endpoints (git, sqlite, server plugins, sync)
    return jsonResponse(
      {
        purelukerDegraded: true,
        route: path,
        reason: 'Endpoint requires Node.js server runtime and is gracefully stubbed in PureLuker.',
      },
      200,
    );
  }
}
