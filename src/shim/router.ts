import { Hono, type Context } from 'hono';
import { createStore, STORE_NAMES, type StorageAdapter, type StoreName } from './store.js';
import { tLocale } from './i18n.js';
import { GenerationClient, type ChatCompletionPayload } from './generation-client.js';
import { applyJsonPatch } from './json-patch.js';
import { embedCharacterInPng, extractCharacterFromPng, isPngBytes } from './png-card.js';
import { decodeExact, encodeExact } from './tokenizer.js';
import { smartFetch } from './smart-fetch.js';
import {
  deleteRecoveryPoint,
  exportDefaultUserZip,
  importDefaultUserZip,
  listRecoveryPoints,
  previewDefaultUserZip,
  readRecoveryZip,
  type ConflictStrategy,
} from './backup-archive.js';
import {
  copyMediaEntry,
  deleteMediaEntry,
  loadMediaBytes,
  storeMediaBytes,
  storeMediaInput,
} from './opfs-storage.js';
import {
  inferExtensionMime,
  installGitHubExtension,
  listInstalledExtensions,
  uninstallExtension,
} from './extension-installer.js';
import { resolveJustBashUrl } from './host-mode.js';
import {
  PURELUKER_CAPABILITIES,
  READ_ONLY_EMPTY_ROUTES,
  isReadOnlyMethod,
  matchBackendRequiredCapability,
} from './capabilities.js';
import type { GenerationTransportState } from './transport-state.js';

export interface BuiltinExtensionEntry {
  name: string;
  manifest: Record<string, unknown> | null;
}

export interface VirtualRouterOptions {
  store?: StorageAdapter;
  generation?: GenerationClient;
  transportState?: GenerationTransportState;
  builtinExtensions?: BuiltinExtensionEntry[];
  versionInfo?: {
    pkgVersion: string;
    agent?: string;
    gitBranch: string;
    gitRevision: string;
    isLatest: boolean;
  };
}

function extractPatchOps(body: Record<string, unknown>, fallback: unknown): unknown {
  if (Array.isArray(body.operations)) return body.operations;
  if (body.operations && typeof body.operations === 'object') return [body.operations];
  if (body.operation && typeof body.operation === 'object') return [body.operation];
  if (body.patch !== undefined) return body.patch;
  if (body.ops !== undefined) return body.ops;
  return fallback;
}

async function hashLocalPassword(raw: string): Promise<string> {
  if (!raw) return '';
  try {
    if (globalThis.crypto?.subtle) {
      const data = new TextEncoder().encode(`pureluker:v1:${raw}`);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fallback below
  }
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `fnv_${h.toString(16)}`;
}

function estimateJsonBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value ?? null)).byteLength;
  } catch {
    return 0;
  }
}

interface VectorEntry {
  id: string;
  collection: string;
  text: string;
  vector: number[];
  metadata?: Record<string, unknown>;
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

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function registerScopedStateRoutes(
  app: Hono,
  prefix: string,
  store: StorageAdapter,
  storeName: StoreName,
  scopeKeyFn: (body: Record<string, unknown>, c: Context) => string,
): void {
  app.all(`${prefix}/list`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const scope = scopeKeyFn(body, c);
    const allKeys = await store.keys(storeName);
    const namespaces = scope
      ? allKeys.filter((k) => k.startsWith(`${scope}::`)).map((k) => k.slice(scope.length + 2))
      : allKeys;
    return c.json({ ok: true, namespaces: namespaces.sort() });
  });

  app.all(`${prefix}/get`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const ns = String(body.namespace || c.req.query('namespace') || '').trim();
    if (!ns) return c.json({ error: 'Expected namespace string.' }, 400);
    const scope = scopeKeyFn(body, c);
    const key = scope ? `${scope}::${ns}` : ns;
    const data = await store.get(storeName, key);
    return c.json({ ok: true, data: data ?? null });
  });

  app.post(`${prefix}/get-batch`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const list = Array.isArray(body.namespaces) ? body.namespaces : [];
    const scope = scopeKeyFn(body, c);
    const data: Record<string, unknown> = {};
    for (const raw of list) {
      const ns = String(raw || '').trim();
      if (!ns) continue;
      const key = scope ? `${scope}::${ns}` : ns;
      data[ns] = (await store.get(storeName, key)) ?? null;
    }
    return c.json({ ok: true, data });
  });

  app.post(`${prefix}/set`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const ns = String(body.namespace || '').trim();
    if (!ns) return c.json({ error: 'Expected namespace string.' }, 400);
    const scope = scopeKeyFn(body, c);
    const key = scope ? `${scope}::${ns}` : ns;
    await store.set(storeName, key, body.data ?? null);
    return c.json({ ok: true });
  });

  app.post(`${prefix}/patch`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const ns = String(body.namespace || '').trim();
    if (!ns) return c.json({ error: 'Expected namespace string.' }, 400);
    const scope = scopeKeyFn(body, c);
    const key = scope ? `${scope}::${ns}` : ns;
    const prev = (await store.get(storeName, key)) ?? {};
    const next = applyJsonPatch(prev, extractPatchOps(body, body.data ?? {}));
    await store.set(storeName, key, next);
    return c.json({ ok: true, data: next });
  });

  app.post(`${prefix}/delete`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const ns = String(body.namespace || '').trim();
    if (!ns) return c.json({ error: 'Expected namespace string.' }, 400);
    const scope = scopeKeyFn(body, c);
    const key = scope ? `${scope}::${ns}` : ns;
    await store.delete(storeName, key);
    return c.json({ ok: true });
  });

  app.post(`${prefix}/delete-all`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const scope = scopeKeyFn(body, c);
    if (!scope) {
      await store.clear(storeName);
    } else {
      const allKeys = await store.keys(storeName);
      for (const k of allKeys) {
        if (k.startsWith(`${scope}::`)) await store.delete(storeName, k);
      }
    }
    return c.json({ ok: true });
  });

  app.post(`${prefix}/rename`, async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const oldNs = String(body.oldNamespace || body.from || '').trim();
    const newNs = String(body.newNamespace || body.to || '').trim();
    if (!oldNs || !newNs) return c.json({ error: 'Expected oldNamespace and newNamespace.' }, 400);
    const scope = scopeKeyFn(body, c);
    const oldKey = scope ? `${scope}::${oldNs}` : oldNs;
    const newKey = scope ? `${scope}::${newNs}` : newNs;
    const val = await store.get(storeName, oldKey);
    if (val !== undefined) {
      await store.set(storeName, newKey, val);
      await store.delete(storeName, oldKey);
    }
    return c.json({ ok: true });
  });
}

export function createVirtualApp(options: VirtualRouterOptions = {}): Hono {
  const store = options.store ?? createStore();
  const generation = options.generation ?? new GenerationClient({ transportState: options.transportState });
  const versionInfo = options.versionInfo ?? {
    pkgVersion: '0.0.1',
    agent: 'PureLuker:0.0.1:static',
    gitBranch: 'pureluker',
    gitRevision: 'hono-browser-shim',
    isLatest: true,
  };
  if (!versionInfo.agent) {
    versionInfo.agent = `PureLuker:${versionInfo.pkgVersion || '0.0.1'}:static`;
  }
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
      nativeConnected: Boolean(options.transportState?.getConnectedNative()),
      capabilities: PURELUKER_CAPABILITIES,
    }),
  );

  // Bootstrap & Metadata
  app.all('/api/bootstrap', async (c) => {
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
    });
  });

  app.all('/api/bootstrap/metadata', async (c) => {
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    const secretState: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(secrets)) {
      if (v) secretState[k] = true;
    }
    return c.json({
      account: 'pureluker-local',
      enable_extensions: true,
      enable_extensions_auto_update: false,
      enable_accounts: false,
      request_compression: { enabled: false },
      secret_state: secretState,
    });
  });

  app.post('/api/ws-ticket', (c) =>
    c.json({ ticket: `pureluker_${Date.now().toString(36)}` }),
  );

  app.get('/api/resources/catalog', async (c) => {
    const [themes, worldNames, quickReplies, presetKeys] = await Promise.all([
      store.list('themes'),
      store.keys('worldinfo'),
      store.keys('quick_replies'),
      store.keys('presets'),
    ]);
    const themeNames = themes.map((e) => String((e.value as Record<string, unknown>)?.name || e.key));
    return c.json({
      presets: {
        novel: [],
        openai: presetKeys,
        textgenerationwebui: [],
        kobold: [],
        instruct: [],
        context: [],
        sysprompt: [],
        reasoning: [],
      },
      worldInfo: { names: worldNames, items: [] },
      themes: { names: themeNames, builtin: [], user: themeNames },
      movingUI: [],
      quickReplies,
    });
  });

  // Settings (matches upstream Luker grouped resource-read ETag + JSON Pointer contract)
  const buildSettingsGrouped = async () => {
    const saved = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(saved)) {
      fields[`/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`] = v;
    }
    const serialized = JSON.stringify(fields);
    let h = 2166136261;
    for (let i = 0; i < serialized.length; i++) {
      h ^= serialized.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const etag = `"pl-${h.toString(16)}-${serialized.length}"`;
    return { saved, fields, etag };
  };
  app.get('/api/settings/fields', async (c) => {
    const { fields, etag } = await buildSettingsGrouped();
    const hasFields = Object.keys(fields).length > 0;
    return c.json({ groups: hasFields ? [{ id: 'root', etag }] : [], fields: [] });
  });
  app.get('/api/settings/group', async (c) => {
    const groupId = c.req.query('group') || 'root';
    const { fields, etag } = await buildSettingsGrouped();
    return c.json({ group: groupId, fields }, 200, { ETag: etag });
  });
  app.get('/api/settings/field', async (c) => {
    const rawPath = c.req.query('path') || '';
    const { saved, etag } = await buildSettingsGrouped();
    const key = rawPath.startsWith('/') ? rawPath.slice(1).replace(/~1/g, '/').replace(/~0/g, '~') : rawPath;
    return c.json(key ? (saved[key] ?? null) : null, 200, { ETag: etag });
  });
  app.all('/api/settings/get', async (c) => {
    const [settings, themes, worldNames, presets, quickReplies] = await Promise.all([
      store.get<Record<string, unknown>>('kv', 'settings'),
      store.list('themes'),
      store.keys('worldinfo'),
      store.list('presets'),
      store.list('quick_replies'),
    ]);
    return c.json({
      settings: JSON.stringify(settings ?? {}),
      themes: themes.map((e) => e.value),
      movingUIPresets: [],
      quickReplyPresets: quickReplies.map((e) => e.value),
      world_names: worldNames,
      openai_settings: presets.map((e) => (typeof e.value === 'string' ? e.value : JSON.stringify(e.value))),
      openai_setting_names: presets.map((e) => e.key),
      novelai_settings: [],
      novelai_setting_names: [],
      koboldai_settings: [],
      koboldai_setting_names: [],
      textgenerationwebui_presets: [],
      textgenerationwebui_preset_names: [],
      instruct: [],
      context: [],
      sysprompt: [],
      reasoning: [],
      enable_extensions: true,
      enable_extensions_auto_update: false,
      enable_accounts: false,
      request_compression: { enabled: false, minPayloadSize: 0 },
    });
  });
  app.post('/api/settings/save', async (c) => {
    await store.set('kv', 'settings', await parseBody(c));
    return c.json({ result: 'ok' });
  });
  app.post('/api/settings/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const prev = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    const next = applyJsonPatch(prev, extractPatchOps(body, body));
    await store.set('kv', 'settings', next);
    return c.json({ ok: true, result: 'ok' });
  });
  interface StoredSettingsSnapshot {
    name: string;
    date: number;
    size: number;
    content: string;
    id?: string;
    timestamp?: number;
    data?: Record<string, unknown>;
  }
  const normalizeSnapshots = (raw: StoredSettingsSnapshot[] | undefined): StoredSettingsSnapshot[] =>
    (raw ?? []).map((s) => {
      const content = typeof s.content === 'string' ? s.content : JSON.stringify(s.data ?? {}, null, 2);
      const date = typeof s.date === 'number' ? s.date : (typeof s.timestamp === 'number' ? s.timestamp : Date.now());
      const name = String(s.name || s.id || `settings_${date}.json`);
      const size = typeof s.size === 'number' ? s.size : estimateJsonBytes(content);
      return { name, date, size, content };
    });

  app.all('/api/settings/get-snapshots', async (c) => {
    const snaps = normalizeSnapshots(await store.get<StoredSettingsSnapshot[]>('kv', 'settings_snapshots'));
    return c.json(snaps.map(({ name, date, size }) => ({ name, date, size })));
  });
  app.post('/api/settings/make-snapshot', async (c) => {
    const settings = (await store.get<Record<string, unknown>>('kv', 'settings')) ?? {};
    const snaps = normalizeSnapshots(await store.get<StoredSettingsSnapshot[]>('kv', 'settings_snapshots'));
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `settings_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`;
    const content = JSON.stringify(settings, null, 2);
    const snap: StoredSettingsSnapshot = { name, date: now.getTime(), size: estimateJsonBytes(content), content };
    snaps.unshift(snap);
    await store.set('kv', 'settings_snapshots', snaps.slice(0, 20));
    return c.json({ ok: true, id: name, name });
  });
  app.post('/api/settings/load-snapshot', async (c) => {
    const body = await parseBody<{ id?: string; name?: string }>(c);
    const snaps = normalizeSnapshots(await store.get<StoredSettingsSnapshot[]>('kv', 'settings_snapshots'));
    const target = body.name || body.id;
    const hit = target ? snaps.find((s) => s.name === target) : snaps[0];
    if (!hit) return c.json({ error: tLocale('未找到该配置快照', 'Snapshot not found') }, 404);
    return c.text(hit.content, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  });
  app.post('/api/settings/restore-snapshot', async (c) => {
    const body = await parseBody<{ id?: string; name?: string }>(c);
    const snaps = normalizeSnapshots(await store.get<StoredSettingsSnapshot[]>('kv', 'settings_snapshots'));
    const target = body.name || body.id;
    const hit = target ? snaps.find((s) => s.name === target) : snaps[0];
    if (!hit) return c.json({ error: tLocale('未找到该配置快照', 'Snapshot not found') }, 404);
    const parsed = JSON.parse(hit.content) as Record<string, unknown>;
    await store.set('kv', 'settings', parsed);
    return c.json({ ok: true, settings: parsed });
  });

  // Characters CRUD + batch + import/export + patch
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
  app.post('/api/characters/import', async (c) => {
    const contentType = (c.req.header('content-type') || '').toLowerCase();
    let cardData: Record<string, unknown> | null = null;
    let pngBytes: Uint8Array | null = null;
    let fileNameHint = '';

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get('avatar') ?? form?.get('file');
      if (file && typeof file !== 'string') {
        fileNameHint = file.name || '';
        const buf = new Uint8Array(await file.arrayBuffer());
        if (isPngBytes(buf)) {
          pngBytes = buf;
          cardData = extractCharacterFromPng(buf);
        } else {
          try {
            cardData = JSON.parse(new TextDecoder().decode(buf)) as Record<string, unknown>;
          } catch {
            cardData = null;
          }
        }
      }
      if (!cardData && form) {
        const rawJson = form.get('data') ?? form.get('character');
        if (typeof rawJson === 'string') {
          try {
            cardData = JSON.parse(rawJson) as Record<string, unknown>;
          } catch {
            cardData = null;
          }
        }
      }
    } else if (contentType.includes('image/png') || contentType.includes('application/octet-stream')) {
      const buf = new Uint8Array(await c.req.arrayBuffer());
      if (isPngBytes(buf)) {
        pngBytes = buf;
        cardData = extractCharacterFromPng(buf);
      }
    }

    if (!cardData) {
      return upsertCharacter(c);
    }

    const inner = (cardData.data && typeof cardData.data === 'object' ? cardData.data : cardData) as Record<string, unknown>;
    const name = String(inner.name || cardData.name || fileNameHint.replace(/\.[^.]+$/, '') || 'Imported Character');
    const baseName = fileNameHint.endsWith('.png') ? fileNameHint : `${name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'char'}_${Date.now()}.png`;
    const merged: Record<string, unknown> = {
      ...cardData,
      ...inner,
      name,
      avatar: baseName,
      date_last_chat: Date.now(),
    };
    await store.set('characters', baseName, merged);
    if (pngBytes) {
      await storeMediaBytes(store, 'avatars', baseName, pngBytes, 'image/png');
    }
    return c.json({ ok: true, file_name: baseName, avatar: baseName, name });
  });
  app.post('/api/characters/edit-avatar', upsertCharacter);

  app.post('/api/characters/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = String(body.avatar_url || body.avatar || body.name || '');
    if (!key) return c.json({ error: 'Missing avatar_url' }, 400);
    const prev = (await store.get<Record<string, unknown>>('characters', key)) ?? { avatar: key };
    const next = applyJsonPatch(prev, extractPatchOps(body, body.data ?? {}));
    await store.set('characters', key, next);
    return c.json({ ok: true, character: next });
  });
  app.post('/api/characters/export', async (c) => {
    const body = await parseBody<{ avatar_url?: string; format?: string }>(c);
    const item = body.avatar_url ? await store.get<Record<string, unknown>>('characters', body.avatar_url) : undefined;
    if (!item) return c.json({ error: 'Not found' }, 404);
    if (String(body.format || '').toLowerCase() === 'png') {
      const avatarMedia = await loadMediaBytes(store, 'avatars', body.avatar_url!);
      const basePng = avatarMedia && isPngBytes(avatarMedia.bytes) ? avatarMedia.bytes : null;
      const pngOut = embedCharacterInPng(item, basePng);
      return new Response(pngOut as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(body.avatar_url!)}"`,
        },
      });
    }
    return c.json(item);
  });
  app.post('/api/characters/duplicate', async (c) => {
    const body = await parseBody<{ avatar_url?: string }>(c);
    const src = body.avatar_url ? await store.get<Record<string, unknown>>('characters', body.avatar_url) : undefined;
    if (!src) return c.json({ error: 'Not found' }, 404);
    const newKey = `copy_${Date.now()}_${body.avatar_url}`;
    const copy = { ...src, avatar: newKey, name: `${String(src.name || 'Character')} (Copy)` };
    await store.set('characters', newKey, copy);
    return c.json({ ok: true, path: newKey, avatar: newKey });
  });
  app.post('/api/characters/batch-duplicate', async (c) => {
    const body = await parseBody<{ avatars?: string[]; items?: string[] }>(c);
    const targets = body.avatars ?? body.items ?? [];
    const created: string[] = [];
    for (const avatar of targets) {
      const src = await store.get<Record<string, unknown>>('characters', avatar);
      if (!src) continue;
      const newKey = `copy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${avatar}`;
      await store.set('characters', newKey, { ...src, avatar: newKey, name: `${String(src.name || 'Character')} (Copy)` });
      created.push(newKey);
    }
    return c.json({ ok: true, created });
  });
  app.post('/api/characters/batch-favorite', async (c) => {
    const body = await parseBody<{ avatars?: string[]; fav?: boolean }>(c);
    for (const avatar of body.avatars ?? []) {
      const src = await store.get<Record<string, unknown>>('characters', avatar);
      if (!src) continue;
      await store.set('characters', avatar, { ...src, fav: Boolean(body.fav) });
    }
    return c.json({ ok: true });
  });
  const renameCharacter = async (c: Context) => {
    const body = await parseBody<{ avatar_url?: string; new_name?: string }>(c);
    const oldKey = String(body.avatar_url || '');
    const newName = String(body.new_name || '').trim();
    if (!oldKey || !newName) return c.json({ error: 'Missing avatar_url or new_name' }, 400);
    const src = await store.get<Record<string, unknown>>('characters', oldKey);
    if (!src) return c.json({ error: 'Not found' }, 404);
    await store.set('characters', oldKey, { ...src, name: newName });
    return c.json({ ok: true, name: newName, avatar: oldKey });
  };
  app.post('/api/characters/rename', renameCharacter);
  app.post('/api/characters/rename-atomic', renameCharacter);
  app.post('/api/characters/delete', async (c) => {
    const body = await parseBody<{ avatar_url?: string; avatar?: string }>(c);
    const key = body.avatar_url || body.avatar;
    if (key) await store.delete('characters', key);
    return c.json({ ok: true });
  });
  app.post('/api/characters/delete-batch', async (c) => {
    const body = await parseBody<{ avatars?: string[]; items?: string[] }>(c);
    for (const key of body.avatars ?? body.items ?? []) {
      await store.delete('characters', key);
    }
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

  // Chats CRUD + append/patch/branch/merge/split/search/recent/group
  const chatKeyOf = (b: Record<string, unknown>, isGroup = false) =>
    `${isGroup ? 'group:' : ''}${String(b.id || b.group_id || b.avatar_url || 'default')}::${String(b.chatfile || b.file_name || b.id || 'default')}`;

  app.post('/api/chats/get', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    return c.json((await store.get('chats', chatKeyOf(body))) ?? []);
  });
  app.post('/api/chats/save', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.set('chats', chatKeyOf(body), Array.isArray(body.chat) ? body.chat : []);
    return c.json({ result: 'ok' });
  });
  app.post('/api/chats/append', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body);
    const cur = (await store.get<unknown[]>('chats', key)) ?? [];
    const items = Array.isArray(body.messages) ? body.messages : body.message ? [body.message] : [];
    const next = [...cur, ...items];
    await store.set('chats', key, next);
    return c.json({ ok: true, count: next.length });
  });
  app.post('/api/chats/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body);
    const cur = (await store.get<unknown[]>('chats', key)) ?? [];
    const next = applyJsonPatch(cur, extractPatchOps(body, []));
    await store.set('chats', key, next);
    return c.json({ ok: true });
  });
  app.post('/api/chats/meta/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = `meta::${chatKeyOf(body)}`;
    const prev = (await store.get<Record<string, unknown>>('kv', key)) ?? {};
    const next = applyJsonPatch(prev, extractPatchOps(body, body.meta ?? {}));
    await store.set('kv', key, next);
    return c.json({ ok: true, meta: next });
  });
  const deleteChat = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.delete('chats', chatKeyOf(body));
    return c.json({ ok: true });
  };
  app.post('/api/chats/delete', deleteChat);
  app.post('/api/chats/delete-atomic', deleteChat);
  const renameChat = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const oldKey = chatKeyOf({ avatar_url: body.avatar_url, file_name: body.original_file || body.file_name });
    const newName = String(body.renamed_file || body.new_name || '').trim();
    if (!newName) return c.json({ error: 'Missing renamed_file' }, 400);
    const newKey = chatKeyOf({ avatar_url: body.avatar_url, file_name: newName });
    const data = await store.get('chats', oldKey);
    if (data !== undefined) {
      await store.set('chats', newKey, data);
      await store.delete('chats', oldKey);
    }
    return c.json({ ok: true, file_name: newName });
  };
  app.post('/api/chats/rename', renameChat);
  app.post('/api/chats/rename-atomic', renameChat);
  app.post('/api/chats/branch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const src = (await store.get<unknown[]>('chats', chatKeyOf(body))) ?? [];
    const mesid = typeof body.mesid === 'number' ? body.mesid : src.length - 1;
    const branchFile = String(body.branch_name || `${String(body.file_name || 'chat')}_branch_${Date.now()}`);
    await store.set('chats', chatKeyOf({ avatar_url: body.avatar_url, file_name: branchFile }), src.slice(0, mesid + 1));
    return c.json({ ok: true, file_name: branchFile });
  });
  app.post('/api/chats/split', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const src = (await store.get<unknown[]>('chats', chatKeyOf(body))) ?? [];
    const idx = typeof body.index === 'number' ? body.index : Math.floor(src.length / 2);
    const newFile = String(body.new_file || `split_${Date.now()}`);
    await store.set('chats', chatKeyOf({ avatar_url: body.avatar_url, file_name: newFile }), src.slice(idx));
    return c.json({ ok: true, file_name: newFile });
  });
  app.post('/api/chats/merge', async (c) => {
    const body = await parseBody<{ avatar_url?: string; target?: string; source?: string }>(c);
    const a = (await store.get<unknown[]>('chats', chatKeyOf({ avatar_url: body.avatar_url, file_name: body.target }))) ?? [];
    const b = (await store.get<unknown[]>('chats', chatKeyOf({ avatar_url: body.avatar_url, file_name: body.source }))) ?? [];
    const merged = [...a, ...b];
    await store.set('chats', chatKeyOf({ avatar_url: body.avatar_url, file_name: body.target }), merged);
    return c.json({ ok: true, count: merged.length });
  });
  app.post('/api/chats/import', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body);
    await store.set('chats', key, Array.isArray(body.chat) ? body.chat : Array.isArray(body.data) ? body.data : []);
    return c.json({ ok: true, file_name: body.file_name || 'imported.jsonl' });
  });
  const serializeChatJsonl = (messages: unknown[]) =>
    messages.map((m) => JSON.stringify(m)).join('\n');

  app.post('/api/chats/export', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const isGroup = Boolean(body.is_group);
    const messages = (await store.get<unknown[]>('chats', chatKeyOf(body, isGroup))) ?? [];
    const format = String(body.format || 'jsonl').toLowerCase();
    const content = format === 'json' ? JSON.stringify(messages, null, 2) : serializeChatJsonl(messages);
    return c.json({ ok: true, result: content, count: messages.length, format });
  });
  app.post('/api/chats/export/ticket', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const isGroup = Boolean(body.is_group);
    const messages = (await store.get<unknown[]>('chats', chatKeyOf(body, isGroup))) ?? [];
    const ticket = `export_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const jsonl = serializeChatJsonl(messages);
    await store.set('kv', `export_ticket::${ticket}`, {
      file_name: String(body.file_name || 'chat.jsonl'),
      jsonl,
      createdAt: Date.now(),
    });
    return c.json({ ok: true, ticket, count: messages.length, result: jsonl });
  });
  app.get('/api/chats/export/download/:ticket', async (c) => {
    const ticket = c.req.param('ticket');
    const saved = await store.get<{ file_name?: string; jsonl?: string }>('kv', `export_ticket::${ticket}`);
    if (!saved) return c.json({ error: 'Export ticket not found' }, 404);
    return new Response(saved.jsonl || '', {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(saved.file_name || 'chat.jsonl')}"`,
      },
    });
  });
  app.all('/api/chats/recent', async (c) => {
    const all = await store.list<Array<{ send_date?: string }>>('chats');
    return c.json(
      all.slice(0, 30).map((e) => {
        const [avatar, file] = e.key.split('::');
        return { avatar, file_name: file, chat_items: Array.isArray(e.value) ? e.value.length : 0 };
      }),
    );
  });
  app.post('/api/chats/search', async (c) => {
    const body = await parseBody<{ query?: string; avatar_url?: string }>(c);
    const q = String(body.query || '').toLowerCase();
    const all = await store.list<Array<{ mes?: string; name?: string }>>('chats');
    const results: Array<{ key: string; index: number; mes: string }> = [];
    for (const entry of all) {
      if (body.avatar_url && !entry.key.startsWith(`${body.avatar_url}::`)) continue;
      if (!Array.isArray(entry.value)) continue;
      entry.value.forEach((m, index) => {
        const mes = String(m?.mes || '');
        if (q && mes.toLowerCase().includes(q)) results.push({ key: entry.key, index, mes });
      });
    }
    return c.json({ results });
  });
  app.post('/api/chats/convert-to-group', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const groupId = `group_${Date.now()}`;
    const chatData = (await store.get<unknown[]>('chats', chatKeyOf(body))) ?? [];
    await store.set('chats', `group:${groupId}::${groupId}`, chatData);
    await store.set('groups', groupId, { id: groupId, name: String(body.name || 'Converted Group'), members: body.avatar_url ? [body.avatar_url] : [] });
    return c.json({ ok: true, id: groupId });
  });

  // Group chats
  app.post('/api/chats/group/get', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    return c.json((await store.get('chats', chatKeyOf(body, true))) ?? []);
  });
  app.post('/api/chats/group/save', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.set('chats', chatKeyOf(body, true), Array.isArray(body.chat) ? body.chat : []);
    return c.json({ result: 'ok' });
  });
  app.post('/api/chats/group/append', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body, true);
    const cur = (await store.get<unknown[]>('chats', key)) ?? [];
    const items = Array.isArray(body.messages) ? body.messages : body.message ? [body.message] : [];
    await store.set('chats', key, [...cur, ...items]);
    return c.json({ ok: true });
  });
  app.post('/api/chats/group/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body, true);
    const cur = (await store.get<unknown[]>('chats', key)) ?? [];
    await store.set('chats', key, applyJsonPatch(cur, extractPatchOps(body, [])));
    return c.json({ ok: true });
  });
  app.post('/api/chats/group/meta/patch', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = `meta::${chatKeyOf(body, true)}`;
    const prev = (await store.get<Record<string, unknown>>('kv', key)) ?? {};
    await store.set('kv', key, applyJsonPatch(prev, extractPatchOps(body, body.meta ?? {})));
    return c.json({ ok: true });
  });
  const deleteGroupChat = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.delete('chats', chatKeyOf(body, true));
    return c.json({ ok: true });
  };
  app.post('/api/chats/group/delete', deleteGroupChat);
  app.post('/api/chats/group/delete-atomic', deleteGroupChat);
  app.post('/api/chats/group/info', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const key = chatKeyOf(body, true);
    const items = (await store.get<Array<{ mes?: string; send_date?: string }>>('chats', key)) ?? [];
    const last = items[items.length - 1];
    return c.json({
      file_name: String(body.id || body.file_name || key),
      chat_items: items.length,
      file_size: JSON.stringify(items).length,
      last_mes: last?.send_date || '',
      mes: last?.mes || '',
    });
  });
  app.all('/api/chats/group/list', async (c) => {
    const keys = await store.keys('chats');
    return c.json(keys.filter((k) => k.startsWith('group:')));
  });
  app.post('/api/chats/group/import', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.set('chats', chatKeyOf(body, true), Array.isArray(body.chat) ? body.chat : []);
    return c.json({ ok: true });
  });
  app.post('/api/chats/group/merge', async (c) => {
    const body = await parseBody<{ id?: string; target?: string; source?: string }>(c);
    const targetId = body.target || body.id || 'default';
    const sourceId = body.source || '';
    const a = (await store.get<unknown[]>('chats', chatKeyOf({ id: targetId }, true))) ?? [];
    const b = sourceId ? ((await store.get<unknown[]>('chats', chatKeyOf({ id: sourceId }, true))) ?? []) : [];
    const merged = [...a, ...b];
    await store.set('chats', chatKeyOf({ id: targetId }, true), merged);
    return c.json({ ok: true, id: targetId, count: merged.length });
  });
  app.post('/api/chats/group/split', async (c) => {
    const body = await parseBody<{ id?: string; index?: number; new_id?: string }>(c);
    const src = (await store.get<unknown[]>('chats', chatKeyOf({ id: body.id }, true))) ?? [];
    const idx = typeof body.index === 'number' ? body.index : Math.floor(src.length / 2);
    const newId = String(body.new_id || `${String(body.id || 'group')}_split_${Date.now()}`);
    await store.set('chats', chatKeyOf({ id: newId }, true), src.slice(idx));
    return c.json({ ok: true, id: newId, count: Math.max(0, src.length - idx) });
  });

  // World Info CRUD + list/batch/patch/rename/import
  app.all('/api/worldinfo/list', async (c) => c.json(await store.keys('worldinfo')));
  app.all('/api/worldinfo/list-lite', async (c) => c.json(await store.keys('worldinfo')));
  app.all('/api/worldinfo/get', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    const name = body.name || c.req.query('name');
    return c.json((name ? await store.get('worldinfo', name) : null) ?? { entries: {} });
  });
  app.post('/api/worldinfo/get-batch', async (c) => {
    const body = await parseBody<{ names?: string[] }>(c);
    const out: Record<string, unknown> = {};
    for (const n of body.names ?? []) out[n] = (await store.get('worldinfo', n)) ?? { entries: {} };
    return c.json(out);
  });
  const upsertWorldInfo = async (c: Context) => {
    const body = await parseBody<{ name?: string; data?: unknown }>(c);
    if (body.name) await store.set('worldinfo', body.name, body.data ?? { entries: {} });
    return c.json({ ok: true });
  };
  app.post('/api/worldinfo/edit', upsertWorldInfo);
  app.post('/api/worldinfo/import', upsertWorldInfo);
  app.post('/api/worldinfo/patch', async (c) => {
    const body = await parseBody<{ name?: string; patch?: unknown; ops?: unknown }>(c);
    if (!body.name) return c.json({ error: 'Missing name' }, 400);
    const prev = (await store.get('worldinfo', body.name)) ?? { entries: {} };
    await store.set('worldinfo', body.name, applyJsonPatch(prev, extractPatchOps(body as Record<string, unknown>, {})));
    return c.json({ ok: true });
  });
  app.post('/api/worldinfo/rename', async (c) => {
    const body = await parseBody<{ oldName?: string; newName?: string; name?: string }>(c);
    const from = body.oldName || body.name;
    if (!from || !body.newName) return c.json({ error: 'Missing names' }, 400);
    const val = await store.get('worldinfo', from);
    if (val !== undefined) {
      await store.set('worldinfo', body.newName, val);
      await store.delete('worldinfo', from);
    }
    return c.json({ ok: true });
  });
  app.post('/api/worldinfo/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('worldinfo', body.name);
    return c.json({ ok: true });
  });
  app.post('/api/worldinfo/delete-batch', async (c) => {
    const body = await parseBody<{ names?: string[] }>(c);
    for (const n of body.names ?? []) await store.delete('worldinfo', n);
    return c.json({ ok: true });
  });

  // Presets CRUD + batch/patch/rename/restore
  app.all('/api/presets/list', async (c) => c.json(await store.keys('presets')));
  app.get('/api/presets/get', async (c) => {
    const name = c.req.query('name') || '';
    return c.json((name ? await store.get('presets', name) : null) ?? {});
  });
  app.post('/api/presets/save', async (c) => {
    const body = await parseBody<{ name?: string; preset?: unknown }>(c);
    if (body.name) await store.set('presets', body.name, body.preset ?? body);
    return c.json({ name: body.name ?? '' });
  });
  app.post('/api/presets/patch', async (c) => {
    const body = await parseBody<{ name?: string; patch?: unknown; ops?: unknown }>(c);
    if (!body.name) return c.json({ error: 'Missing name' }, 400);
    const prev = (await store.get('presets', body.name)) ?? {};
    await store.set('presets', body.name, applyJsonPatch(prev, extractPatchOps(body as Record<string, unknown>, {})));
    return c.json({ ok: true });
  });
  app.post('/api/presets/rename', async (c) => {
    const body = await parseBody<{ oldName?: string; newName?: string }>(c);
    if (!body.oldName || !body.newName) return c.json({ error: 'Missing names' }, 400);
    const val = await store.get('presets', body.oldName);
    if (val !== undefined) {
      await store.set('presets', body.newName, val);
      await store.delete('presets', body.oldName);
    }
    return c.json({ ok: true });
  });
  app.post('/api/presets/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('presets', body.name);
    return c.json({ ok: true });
  });
  app.post('/api/presets/delete-batch', async (c) => {
    const body = await parseBody<{ names?: string[] }>(c);
    for (const n of body.names ?? []) await store.delete('presets', n);
    return c.json({ ok: true });
  });
  app.post('/api/presets/restore', async (c) => c.json({ ok: true }));
  app.post('/api/presets/restore-default', async (c) => c.json({ ok: true }));

  // Scoped State routes (powers Memory Graph, Card App, Presets State & Orchestrator)
  registerScopedStateRoutes(app, '/api/state', store, 'state', () => '');
  registerScopedStateRoutes(app, '/api/chats/state', store, 'chat_state', (b, c) =>
    String(b.chatId || b.file_name || c.req.query('chatId') || 'default'),
  );
  registerScopedStateRoutes(app, '/api/characters/state', store, 'char_state', (b, c) =>
    String(b.avatar_url || b.avatar || c.req.query('avatar') || 'default'),
  );
  registerScopedStateRoutes(app, '/api/presets/state', store, 'preset_state', (b, c) =>
    String(b.preset || b.name || c.req.query('preset') || 'default'),
  );

  // Groups
  app.all('/api/groups/all', async (c) => c.json((await store.list('groups')).map((e) => e.value)));
  const upsertGroup = async (c: Context) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const id = String(body.id || `group_${Date.now()}`);
    const record = { ...body, id };
    await store.set('groups', id, record);
    return c.json(record);
  };
  app.post('/api/groups/create', upsertGroup);
  app.post('/api/groups/edit', upsertGroup);
  const deleteGroup = async (c: Context) => {
    const body = await parseBody<{ id?: string }>(c);
    if (body.id) await store.delete('groups', body.id);
    return c.json({ ok: true });
  };
  app.post('/api/groups/delete', deleteGroup);
  app.post('/api/groups/delete-atomic', deleteGroup);

  // Secrets
  const readSecrets = async (c: Context) => {
    const body = await parseBody<{ key?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) return c.json({ value: secrets[body.key] ?? '' });
    return c.json(Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, Boolean(v)])));
  };
  app.all('/api/secrets/read', readSecrets);
  app.all('/api/secrets/find', readSecrets);
  app.all('/api/secrets/view', readSecrets);
  app.all('/api/secrets/settings', async (c) => c.json({ allowKeysExposure: false }));
  app.post('/api/secrets/write', async (c) => {
    const body = await parseBody<{ key?: string; value?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) secrets[body.key] = body.value ?? '';
    await store.set('secrets', 'all', secrets);
    return c.json({ ok: true });
  });
  app.post('/api/secrets/rename', async (c) => {
    const body = await parseBody<{ key?: string; newKey?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key && body.newKey && body.key in secrets) {
      secrets[body.newKey] = secrets[body.key] ?? '';
      delete secrets[body.key];
      await store.set('secrets', 'all', secrets);
    }
    return c.json({ ok: true });
  });
  app.post('/api/secrets/rotate', async (c) => c.json({ ok: true }));
  app.post('/api/secrets/delete', async (c) => {
    const body = await parseBody<{ key?: string }>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    if (body.key) delete secrets[body.key];
    await store.set('secrets', 'all', secrets);
    return c.json({ ok: true });
  });

  // Themes / Quick Replies / Backgrounds
  app.all('/api/themes', async (c) => c.json((await store.list('themes')).map((e) => e.value)));
  app.all('/api/themes/get', async (c) => c.json((await store.list('themes')).map((e) => e.value)));
  app.post('/api/themes/save', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    await store.set('themes', body.name || 'custom', body);
    return c.json({ ok: true });
  });
  app.post('/api/themes/rename', async (c) => {
    const body = await parseBody<{ oldName?: string; newName?: string }>(c);
    if (!body.oldName || !body.newName) return c.json({ error: 'Missing names' }, 400);
    const val = await store.get<Record<string, unknown>>('themes', body.oldName);
    if (val) {
      await store.set('themes', body.newName, { ...val, name: body.newName });
      await store.delete('themes', body.oldName);
    }
    return c.json({ ok: true });
  });
  app.post('/api/themes/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('themes', body.name);
    return c.json({ ok: true });
  });
  app.post('/api/themes/delete-batch', async (c) => {
    const body = await parseBody<{ names?: string[] }>(c);
    for (const n of body.names ?? []) await store.delete('themes', n);
    return c.json({ ok: true });
  });

  app.all('/api/quick-replies', async (c) => c.json((await store.list('quick_replies')).map((e) => e.value)));
  app.post('/api/quick-replies/save', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    await store.set('quick_replies', body.name || 'default', body);
    return c.json({ ok: true });
  });
  app.post('/api/quick-replies/delete', async (c) => {
    const body = await parseBody<{ name?: string }>(c);
    if (body.name) await store.delete('quick_replies', body.name);
    return c.json({ ok: true });
  });
  app.post('/api/quick-replies/rename', async (c) => {
    const body = await parseBody<{ oldName?: string; newName?: string }>(c);
    if (!body.oldName || !body.newName) return c.json({ error: 'Missing names' }, 400);
    const val = await store.get('quick_replies', body.oldName);
    if (val !== undefined) {
      await store.set('quick_replies', body.newName, val);
      await store.delete('quick_replies', body.oldName);
    }
    return c.json({ ok: true });
  });

  app.all('/api/backgrounds/all', async (c) =>
    c.json({ images: await store.keys('backgrounds'), config: {} }),
  );
  app.all('/api/backgrounds/folders', async (c) => c.json([]));
  app.post('/api/backgrounds/upload', async (c) => {
    const body = await parseBody<{ image?: string; data?: string; name?: string }>(c);
    const name = body.image || body.name || `bg_${Date.now()}.png`;
    await storeMediaInput(store, 'backgrounds', name, body.data ?? '');
    return c.json({ ok: true, image: name });
  });
  app.post('/api/backgrounds/delete', async (c) => {
    const body = await parseBody<{ bg?: string; name?: string }>(c);
    const key = body.bg || body.name;
    if (key) await deleteMediaEntry(store, 'backgrounds', key);
    return c.json({ ok: true });
  });
  app.post('/api/backgrounds/rename', async (c) => {
    const body = await parseBody<{ old_bg?: string; new_bg?: string }>(c);
    if (!body.old_bg || !body.new_bg) return c.json({ error: 'Missing names' }, 400);
    if (await copyMediaEntry(store, 'backgrounds', body.old_bg, body.new_bg)) {
      await deleteMediaEntry(store, 'backgrounds', body.old_bg);
    }
    return c.json({ ok: true });
  });
  app.post('/api/backgrounds/copy', async (c) => {
    const body = await parseBody<{ bg?: string; target?: string }>(c);
    if (!body.bg || !body.target) return c.json({ error: 'Missing names' }, 400);
    await copyMediaEntry(store, 'backgrounds', body.bg, body.target);
    return c.json({ ok: true });
  });

  // Workbench AI Turns & Virtual Filesystem (IndexedDB-backed + lazy just-bash/browser)
  const loadJustBash = async () => {
    const g = globalThis as Record<string, unknown>;
    const url = resolveJustBashUrl(
      typeof g.__PURELUKER_JUST_BASH_URL__ === 'string' ? g.__PURELUKER_JUST_BASH_URL__ : null,
      typeof g.__PURELUKER_ASSET_BASE__ === 'string' ? g.__PURELUKER_ASSET_BASE__ : null,
      typeof g.__PURELUKER_BASE_PATH__ === 'string' ? g.__PURELUKER_BASE_PATH__ : './',
    );
    return (await import(/* @vite-ignore */ url)) as {
      Bash: new (opts?: { fs?: unknown; cwd?: string }) => {
        exec: (cmd: string) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
      };
      InMemoryFs: new (files?: Record<string, string>) => {
        getAllPaths?: () => string[];
        readFile?: (p: string) => Promise<string>;
      };
    };
  };

  app.post('/api/ai/vfs/bash', async (c) => {
    const body = await parseBody<{ command?: string; cwd?: string; callId?: string }>(c);
    const command = String(body.command || '').trim();
    if (!command) return c.json({ error: 'Missing command' }, 400);
    const cwd = String(body.cwd || '/');
    try {
      const entries = await store.list<string>('vfs');
      const initialFiles: Record<string, string> = {};
      for (const e of entries) {
        const key = e.key.startsWith('/') ? e.key : `/${e.key}`;
        initialFiles[key] = String(e.value ?? '');
      }
      const { Bash, InMemoryFs } = await loadJustBash();
      const vfs = new InMemoryFs(initialFiles);
      const bash = new Bash({ fs: vfs, cwd });
      const result = await bash.exec(command);
      if (typeof vfs.getAllPaths === 'function' && typeof vfs.readFile === 'function') {
        const nextPaths = new Set(vfs.getAllPaths());
        for (const p of nextPaths) {
          try {
            const content = await vfs.readFile(p);
            await store.set('vfs', p, content);
          } catch {
            // Skip directories / unreadable entries
          }
        }
        for (const prevPath of Object.keys(initialFiles)) {
          if (!nextPaths.has(prevPath)) {
            await store.delete('vfs', prevPath);
          }
        }
      }
      return c.json({
        ok: result.exitCode === 0,
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.exitCode,
        cwd,
        runtime: 'just-bash-browser',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Browser virtual bash execution failed.';
      const isMissingChunk = /Failed to fetch dynamically imported module|Cannot find module|ERR_MODULE_NOT_FOUND|404/i.test(msg);
      return c.json(
        {
          ok: false,
          stdout: '',
          stderr: isMissingChunk
            ? `Optional just-bash.browser.js chunk is not hosted next to the shim (${msg}). Co-host just-bash.browser.js or set globalThis.__PURELUKER_JUST_BASH_URL__, or switch to host/native mode.`
            : msg,
          exitCode: 1,
          cwd,
          runtime: 'just-bash-browser',
        },
        isMissingChunk ? 501 : 500,
      );
    }
  });

  app.post('/api/ai/page/action', async (c) => {
    const body = await parseBody<{ action?: string; params?: Record<string, unknown> }>(c);
    return c.json({
      ok: true,
      local: true,
      action: body.action || '',
      result: null,
      note: 'Handled in local single-tab browser mode (no server WebSocket bridge required).',
    });
  });

  app.post('/api/ai/turns/begin', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const turnId = String(body.turnId || `turn_${Date.now()}`);
    await store.set('turns', turnId, { id: turnId, status: 'active', startedAt: Date.now(), meta: body });
    return c.json({ ok: true, turnId });
  });
  app.post('/api/ai/turns/finalize', async (c) => {
    const body = await parseBody<{ turnId?: string }>(c);
    if (body.turnId) {
      const prev = (await store.get<Record<string, unknown>>('turns', body.turnId)) ?? {};
      await store.set('turns', body.turnId, { ...prev, status: 'finalized', finalizedAt: Date.now() });
    }
    return c.json({ ok: true });
  });
  app.post('/api/ai/turns/revert', async (c) => {
    const body = await parseBody<{ turnId?: string }>(c);
    if (body.turnId) await store.delete('turns', body.turnId);
    return c.json({ ok: true });
  });
  app.post('/api/ai/vfs/read', async (c) => {
    const body = await parseBody<{ path?: string }>(c);
    const filePath = String(body.path || '');
    const content = filePath ? await store.get<string>('vfs', filePath) : undefined;
    if (content === undefined) return c.json({ error: 'File not found in local VFS' }, 404);
    return c.json({ ok: true, path: filePath, content });
  });
  app.post('/api/ai/vfs/write', async (c) => {
    const body = await parseBody<{ path?: string; content?: string }>(c);
    const filePath = String(body.path || '');
    if (!filePath) return c.json({ error: 'Missing path' }, 400);
    await store.set('vfs', filePath, String(body.content ?? ''));
    return c.json({ ok: true, path: filePath });
  });
  app.post('/api/ai/vfs/edit', async (c) => {
    const body = await parseBody<{ path?: string; oldText?: string; newText?: string }>(c);
    const filePath = String(body.path || '');
    if (!filePath) return c.json({ error: 'Missing path' }, 400);
    const current = (await store.get<string>('vfs', filePath)) ?? '';
    const next = body.oldText ? current.replace(body.oldText, body.newText ?? '') : String(body.newText ?? current);
    await store.set('vfs', filePath, next);
    return c.json({ ok: true, path: filePath, content: next });
  });

  // Local Vector Store (IndexedDB + pure JS cosine similarity)
  app.post('/api/vector/insert', async (c) => {
    const body = await parseBody<{ collectionId?: string; items?: Array<{ hash?: string; text?: string; vector?: number[]; metadata?: Record<string, unknown> }> }>(c);
    const col = String(body.collectionId || 'default');
    const items = Array.isArray(body.items) ? body.items : [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const id = String(it.hash || `${col}_${Date.now()}_${i}`);
      const entry: VectorEntry = {
        id,
        collection: col,
        text: String(it.text || ''),
        vector: Array.isArray(it.vector) ? it.vector : [],
        metadata: it.metadata,
      };
      await store.set('vectors', `${col}::${id}`, entry);
    }
    return c.json({ ok: true, inserted: items.length });
  });
  app.post('/api/vector/list', async (c) => {
    const body = await parseBody<{ collectionId?: string }>(c);
    const col = String(body.collectionId || '');
    const all = await store.list<VectorEntry>('vectors');
    const hits = col ? all.filter((e) => e.value.collection === col) : all;
    return c.json({ hashes: hits.map((h) => h.value.id), items: hits.map((h) => h.value) });
  });
  app.post('/api/vector/delete', async (c) => {
    const body = await parseBody<{ collectionId?: string; hashes?: string[] }>(c);
    const col = String(body.collectionId || 'default');
    for (const h of body.hashes ?? []) await store.delete('vectors', `${col}::${h}`);
    return c.json({ ok: true });
  });
  app.post('/api/vector/purge', async (c) => {
    const body = await parseBody<{ collectionId?: string }>(c);
    const col = String(body.collectionId || '');
    if (!col) return c.json({ ok: true });
    const all = await store.list<VectorEntry>('vectors');
    for (const e of all) {
      if (e.value.collection === col) await store.delete('vectors', e.key);
    }
    return c.json({ ok: true });
  });
  app.post('/api/vector/purge-all', async (c) => {
    await store.clear('vectors');
    return c.json({ ok: true });
  });
  app.post('/api/vector/query-by-vector', async (c) => {
    const body = await parseBody<{ collectionId?: string; vector?: number[]; topK?: number }>(c);
    const col = String(body.collectionId || '');
    const q = Array.isArray(body.vector) ? body.vector : [];
    const topK = Number(body.topK || 5);
    const all = await store.list<VectorEntry>('vectors');
    const ranked = all
      .filter((e) => !col || e.value.collection === col)
      .map((e) => ({ ...e.value, score: cosineSimilarity(q, e.value.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
    return c.json({ results: ranked });
  });
  app.post('/api/vector/query', async (c) => {
    const body = await parseBody<{ collectionId?: string; searchText?: string; topK?: number }>(c);
    const col = String(body.collectionId || '');
    const q = String(body.searchText || '').toLowerCase();
    const topK = Number(body.topK || 5);
    const all = await store.list<VectorEntry>('vectors');
    const ranked = all
      .filter((e) => !col || e.value.collection === col)
      .map((e) => ({ ...e.value, score: q && e.value.text.toLowerCase().includes(q) ? 1 : 0 }))
      .filter((e) => e.score > 0)
      .slice(0, topK);
    return c.json({ results: ranked });
  });
  app.post('/api/vector/query-multi', async (c) => {
    const body = await parseBody<{ collectionIds?: string[]; searchText?: string; topK?: number }>(c);
    const cols = new Set(body.collectionIds ?? []);
    const q = String(body.searchText || '').toLowerCase();
    const topK = Number(body.topK || 5);
    const all = await store.list<VectorEntry>('vectors');
    const ranked = all
      .filter((e) => cols.size === 0 || cols.has(e.value.collection))
      .map((e) => ({ ...e.value, score: q && e.value.text.toLowerCase().includes(q) ? 1 : 0 }))
      .filter((e) => e.score > 0)
      .slice(0, topK);
    return c.json({ results: ranked });
  });
  app.all('/api/vector/models', (c) => c.json({ models: [], local: true, backend: 'indexeddb-cosine' }));
  app.post('/api/vector/test', (c) => c.json({ ok: true, local: true, backend: 'indexeddb-cosine' }));

  // Avatars, Assets, Sprites, Moving UI, Trash & Data Maid (OPFS + IndexedDB binary backed)
  app.all('/api/avatars/get', async (c) => c.json(await store.keys('avatars')));
  app.post('/api/avatars/upload', async (c) => {
    const body = await parseBody<{ name?: string; avatar?: string; data?: string }>(c);
    const key = String(body.name || body.avatar || `avatar_${Date.now()}.png`);
    await storeMediaInput(store, 'avatars', key, body.data ?? '');
    return c.json({ ok: true, path: key });
  });
  app.post('/api/avatars/copy', async (c) => {
    const body = await parseBody<{ from?: string; to?: string; name?: string; target?: string }>(c);
    const src = body.from || body.name;
    const dst = body.to || body.target;
    if (!src || !dst) return c.json({ error: 'Missing avatar names' }, 400);
    await copyMediaEntry(store, 'avatars', src, dst);
    return c.json({ ok: true });
  });
  app.post('/api/avatars/delete', async (c) => {
    const body = await parseBody<{ avatar?: string; name?: string }>(c);
    const key = body.avatar || body.name;
    if (key) await deleteMediaEntry(store, 'avatars', key);
    return c.json({ ok: true });
  });

  app.all('/api/assets/get', async (c) => c.json({ files: await store.keys('files') }));
  app.post('/api/assets/download', async (c) => {
    const body = await parseBody<{ name?: string; data?: string }>(c);
    const key = String(body.name || `asset_${Date.now()}`);
    await store.set('files', `asset::${key}`, body.data ?? '');
    return c.json({ ok: true, name: key });
  });
  app.post('/api/assets/delete', async (c) => {
    const body = await parseBody<{ name?: string; path?: string }>(c);
    const key = body.name || body.path;
    if (key) await store.delete('files', key.startsWith('asset::') ? key : `asset::${key}`);
    return c.json({ ok: true });
  });

  app.post('/api/sprites/upload', async (c) => {
    const body = await parseBody<{ name?: string; label?: string; data?: string }>(c);
    const key = `sprite::${body.name || 'default'}::${body.label || Date.now()}`;
    await store.set('files', key, body.data ?? '');
    return c.json({ ok: true, key });
  });
  app.post('/api/sprites/upload-zip', async (c) => c.json({ ok: true, imported: 0, local: true }));
  app.post('/api/sprites/delete', async (c) => {
    const body = await parseBody<{ name?: string; label?: string }>(c);
    if (body.name && body.label) await store.delete('files', `sprite::${body.name}::${body.label}`);
    return c.json({ ok: true });
  });

  app.all('/api/moving-ui', async (c) => c.json((await store.get('kv', 'moving_ui')) ?? {}));
  app.post('/api/moving-ui/save', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    const prev = ((await store.get<Record<string, unknown>>('kv', 'moving_ui')) ?? {});
    const name = String(body.name || 'default');
    prev[name] = body;
    await store.set('kv', 'moving_ui', prev);
    return c.json({ ok: true });
  });

  app.post('/api/trash/restore', async (c) => {
    const body = await parseBody<{ tokenId?: string }>(c);
    const entry = body.tokenId ? await store.get<Record<string, unknown>>('kv', `trash::${body.tokenId}`) : undefined;
    if (!entry) return c.json({ error: 'Trash entry not found', code: 'not_found' }, 404);
    await store.delete('kv', `trash::${body.tokenId}`);
    return c.json({ ok: true, restored: entry });
  });
  app.post('/api/trash/commit', async (c) => {
    const body = await parseBody<{ tokenId?: string }>(c);
    if (body.tokenId) await store.delete('kv', `trash::${body.tokenId}`);
    return c.json({ ok: true });
  });

  app.post('/api/data-maid/report', async (c) => {
    const [chars, chats, vectors, vfs] = await Promise.all([
      store.keys('characters'),
      store.keys('chats'),
      store.keys('vectors'),
      store.keys('vfs'),
    ]);
    const token = `maid_${Date.now().toString(36)}`;
    await store.set('kv', `data_maid::${token}`, { createdAt: Date.now() });
    return c.json({
      token,
      report: {
        backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'memory',
        counts: { characters: chars.length, chats: chats.length, vectors: vectors.length, vfs: vfs.length },
        entries: [],
      },
    });
  });
  app.post('/api/data-maid/delete', async (c) => c.json({ ok: true, deleted: 0 }));
  app.post('/api/data-maid/finalize', async (c) => {
    const body = await parseBody<{ token?: string }>(c);
    if (body.token) await store.delete('kv', `data_maid::${body.token}`);
    return c.body(null, 204);
  });

  // Request Inspector & Generation Job Status
  app.all('/api/request-inspector/events', (c) => c.json([]));
  app.all('/api/request-inspector/:id', (c) => c.json({ id: c.req.param('id'), events: [] }));
  app.post('/api/backends/chat-completions/status', (c) =>
    c.json({ ok: true, mode: options.transportState?.mode ?? 'frontend', activeJobs: activeControllers.size }),
  );
  app.all('/api/backends/chat-completions/jobs/active', (c) =>
    c.json({ jobs: Array.from(activeControllers.keys()) }),
  );
  app.all('/api/backends/chat-completions/jobs/status', (c) =>
    c.json({ active: activeControllers.size, jobs: Array.from(activeControllers.keys()) }),
  );
  app.post('/api/backends/chat-completions/jobs/cancel', async (c) => {
    const body = await parseBody<{ id?: string; generation_id?: string }>(c);
    const id = body.id || body.generation_id || '';
    const ctrl = activeControllers.get(id);
    if (ctrl) {
      ctrl.abort();
      activeControllers.delete(id);
    }
    return c.json({ ok: true, cancelled: Boolean(ctrl) });
  });

  // Skills (IndexedDB-backed, including embed pack/extract)
  app.get('/api/skills/bundled-manifest', (c) => c.json({ skills: [] }));
  app.get('/api/skills', async (c) => c.json({ skills: (await store.list('skills')).map((e) => e.value) }));
  app.post('/api/skills/copy-scope', async (c) => c.json({ ok: true }));
  app.post('/api/skills/rename-scope', async (c) => c.json({ ok: true }));
  app.post('/api/skills/import-bundled', async (c) => {
    const body = await parseBody<{ skills?: Array<Record<string, unknown>> }>(c);
    let imported = 0;
    for (const sk of body.skills ?? []) {
      const id = String(sk.id || sk.name || `skill_${Date.now()}_${imported}`);
      await store.set('skills', id, { ...sk, id });
      imported++;
    }
    return c.json({ ok: true, imported });
  });
  app.post('/api/skills/pack-for-embed', async (c) => {
    const body = await parseBody<{ ids?: string[]; scope?: string }>(c);
    const all = await store.list<Record<string, unknown>>('skills');
    const selected = body.ids?.length ? all.filter((e) => body.ids!.includes(e.key)) : all;
    const payload = { version: 1, skills: selected.map((e) => ({ id: e.key, ...e.value })) };
    const encoded =
      typeof Buffer !== 'undefined'
        ? Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
        : btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    return c.json({ ok: true, count: selected.length, embed: encoded, payload });
  });
  const decodeSkillEmbed = (raw: unknown): Array<Record<string, unknown>> => {
    if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
    if (raw && typeof raw === 'object' && Array.isArray((raw as { skills?: unknown[] }).skills)) {
      return (raw as { skills: Array<Record<string, unknown>> }).skills;
    }
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const json =
          typeof Buffer !== 'undefined'
            ? Buffer.from(raw.trim(), 'base64').toString('utf8')
            : decodeURIComponent(escape(atob(raw.trim())));
        const parsed = JSON.parse(json) as { skills?: Array<Record<string, unknown>> };
        return Array.isArray(parsed.skills) ? parsed.skills : [];
      } catch {
        return [];
      }
    }
    return [];
  };
  app.post('/api/skills/extract-embed/preview', async (c) => {
    const body = await parseBody<{ embed?: unknown; payload?: unknown; skills?: unknown }>(c);
    const skills = decodeSkillEmbed(body.embed ?? body.payload ?? body.skills);
    return c.json({ ok: true, count: skills.length, skills });
  });
  app.post('/api/skills/extract-embed/execute', async (c) => {
    const body = await parseBody<{ embed?: unknown; payload?: unknown; skills?: unknown }>(c);
    const skills = decodeSkillEmbed(body.embed ?? body.payload ?? body.skills);
    for (const sk of skills) {
      const id = String(sk.id || sk.name || `skill_${Date.now()}`);
      await store.set('skills', id, { ...sk, id });
    }
    return c.json({ ok: true, imported: skills.length });
  });

  // Media cleanup (IndexedDB avatars / backgrounds / assets)
  app.all('/api/media/deletion-candidates', async (c) => {
    const [chars, avatars, assets, bgs] = await Promise.all([
      store.list<Record<string, unknown>>('characters'),
      store.keys('avatars'),
      store.keys('files'),
      store.keys('backgrounds'),
    ]);
    const usedAvatars = new Set(chars.map((e) => String(e.value?.avatar || e.key)));
    const candidates = [
      ...avatars.filter((k) => !usedAvatars.has(k)).map((k) => ({ store: 'avatars', key: k })),
      ...assets.map((k) => ({ store: 'files', key: k })),
      ...bgs.map((k) => ({ store: 'backgrounds', key: k })),
    ];
    return c.json({ ok: true, candidates });
  });
  app.post('/api/media/delete', async (c) => {
    const body = await parseBody<{ items?: Array<{ store?: string; key?: string; path?: string }> }>(c);
    let deleted = 0;
    for (const item of body.items ?? []) {
      const key = item.key || item.path || '';
      const target = item.store === 'avatars' || item.store === 'backgrounds' || item.store === 'files' ? item.store : 'files';
      if (key) {
        await store.delete(target, key);
        deleted++;
      }
    }
    return c.json({ ok: true, deleted });
  });

  // Transient sessions / Built-in Docs / Local Diagnostics Export
  app.post('/api/transient-sessions/close', async (c) => {
    const body = await parseBody<{ id?: string; sessionId?: string }>(c);
    const id = body.id || body.sessionId || '';
    if (id) await store.delete('kv', `transient_session::${id}`);
    return c.json({ ok: true, closed: Boolean(id) });
  });
  app.all('/api/docs/list', (c) =>
    c.json({
      files: [
        { path: 'index.html', title: 'PureLuker Docs', url: './docs/' },
        { path: 'capabilities.json', title: 'Runtime Capabilities', url: './api/pureluker/capabilities' },
      ],
    }),
  );
  app.all('/api/docs/file', (c) =>
    c.json({
      ok: true,
      path: c.req.query('path') || 'index.html',
      url: './docs/',
      capabilities: PURELUKER_CAPABILITIES,
    }),
  );
  app.all('/api/debug/capture/status', (c) =>
    c.json({ ok: true, capturing: false, runtime: 'pureluker-browser', mode: options.transportState?.mode ?? 'frontend' }),
  );
  app.all('/api/debug/export', async (c) => {
    const [characters, chats, worldinfo, presets, skills] = await Promise.all([
      store.keys('characters'),
      store.keys('chats'),
      store.keys('worldinfo'),
      store.keys('presets'),
      store.keys('skills'),
    ]);
    return c.json({
      ok: true,
      exportedAt: new Date().toISOString(),
      runtime: 'pureluker-browser',
      mode: options.transportState?.mode ?? 'frontend',
      counts: {
        characters: characters.length,
        chats: chats.length,
        worldinfo: worldinfo.length,
        presets: presets.length,
        skills: skills.length,
      },
      capabilities: PURELUKER_CAPABILITIES,
    });
  });

  // Health / Update / Stats / Tokenizers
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
  app.post('/api/stats/recreate', async (c) => {
    const [characters, chats] = await Promise.all([store.keys('characters'), store.keys('chats')]);
    const stats = { characters: characters.length, chats: chats.length, recreatedAt: Date.now() };
    await store.set('kv', 'stats', stats);
    return c.json({ ok: true, stats });
  });
  const tokenizeApprox = (text: string): string[] => {
    const chunks = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9_]{1,4}|\s+|[^\s]/g);
    return chunks ?? [];
  };
  const tokenVocab: string[] = [];
  const tokenIndex = new Map<string, number>();
  const encodeApprox = (text: string): number[] =>
    tokenizeApprox(text).map((tok) => {
      let id = tokenIndex.get(tok);
      if (id === undefined) {
        id = tokenVocab.length + 1;
        tokenVocab.push(tok);
        tokenIndex.set(tok, id);
      }
      return id;
    });
  app.post('/api/tokenizers/:provider/encode', async (c) => {
    const body = await parseBody<{ text?: string; model?: string }>(c);
    const res = await encodeExact(String(body.text || ''), body.model || c.req.param('provider'));
    return c.json(res);
  });
  app.post('/api/tokenizers/:provider/decode', async (c) => {
    const body = await parseBody<{ ids?: number[]; model?: string }>(c);
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isFinite(n)) : [];
    const res = await decodeExact(ids, body.model || c.req.param('provider'));
    return c.json({ ...res, count: ids.length });
  });
  app.post('/api/tokenizers/:provider/count', async (c) => {
    const body = await parseBody<{ text?: string; model?: string }>(c);
    const res = await encodeExact(String(body.text || ''), body.model || c.req.param('provider'));
    return c.json({ count: res.count, encoding: res.encoding, approximate: false });
  });

  // Chat completion generation -> Direct CORS OpenAI-compatible fetch / Remote Proxy (PT/PL v1)
  const handleGenerate = async (c: Context) => {
    const body = await parseBody<ChatCompletionPayload>(c);
    const secrets = (await store.get<Record<string, string>>('secrets', 'all')) ?? {};
    const genId = body.generation_id || `gen_${Date.now()}`;
    const controller = new AbortController();
    activeControllers.set(genId, controller);
    c.req.raw.signal?.addEventListener('abort', () => controller.abort(), { once: true });
    try {
      return await generation.generateChatCompletion(body, { signal: controller.signal, secrets });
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


  // Standard host data/default-user/ ZIP backup & restore
  const handleUserBackup = async (c: Context) => {
    const zipBytes = await exportDefaultUserZip(store);
    const body = new Uint8Array(zipBytes.byteLength);
    body.set(zipBytes);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="default-user.zip"',
      },
    });
  };
  app.get('/api/users/backup', handleUserBackup);
  app.post('/api/users/backup', handleUserBackup);

  const readZipUpload = async (c: Context): Promise<{ bytes: Uint8Array; strategy: ConflictStrategy }> => {
    const ct = c.req.header('content-type') || '';
    if (ct.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      const strategy = (String(form.get('strategy') || 'merge') as ConflictStrategy);
      if (!file || typeof file === 'string') {
        throw new Error('Missing ZIP file field');
      }
      return { bytes: new Uint8Array(await file.arrayBuffer()), strategy };
    }
    const strategy = ((c.req.query('strategy') || 'merge') as ConflictStrategy);
    return { bytes: new Uint8Array(await c.req.arrayBuffer()), strategy };
  };

  app.post('/api/users/restore/preview', async (c) => {
    try {
      const { bytes } = await readZipUpload(c);
      const preview = await previewDefaultUserZip(store, bytes);
      return c.json({ ok: true, ...preview });
    } catch (err) {
      return c.json({ error: String(err) }, 400);
    }
  });

  app.post('/api/users/restore', async (c) => {
    try {
      const { bytes, strategy } = await readZipUpload(c);
      const result = await importDefaultUserZip(store, bytes, strategy);
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ error: String(err) }, 400);
    }
  });

  app.get('/api/users/recovery-points', async (c) => {
    const points = await listRecoveryPoints(store);
    return c.json({ ok: true, points });
  });

  app.get('/api/users/recovery-points/:id/download', async (c) => {
    const id = c.req.param('id');
    const zipBytes = await readRecoveryZip(store, id);
    if (!zipBytes) return c.json({ error: 'Recovery point not found' }, 404);
    const body = new Uint8Array(zipBytes.byteLength);
    body.set(zipBytes);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(id)}.zip"`,
      },
    });
  });

  app.post('/api/users/recovery-points/:id/restore', async (c) => {
    const id = c.req.param('id');
    const zipBytes = await readRecoveryZip(store, id);
    if (!zipBytes) return c.json({ error: 'Recovery point not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { strategy?: ConflictStrategy };
    const result = await importDefaultUserZip(store, zipBytes, body.strategy || 'replace-all', {
      createRecoveryPoint: false,
    });
    return c.json({ ok: true, restoredFrom: id, ...result });
  });

  app.delete('/api/users/recovery-points/:id', async (c) => {
    const ok = await deleteRecoveryPoint(store, c.req.param('id'));
    if (!ok) return c.json({ error: 'Recovery point not found' }, 404);
    return c.json({ ok: true });
  });


  // Luker native Account -> Backup and Restore (ticket download + chunked upload + probe + restore-backup)
  const backupTickets = new Map<string, { bytes: Uint8Array; status: string }>();
  const restoreUploads = new Map<string, { chunks: Map<number, Uint8Array>; finalized?: Uint8Array }>();

  app.post('/api/users/backup/ticket', async (c) => {
    const ticket = `bk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const bytes = await exportDefaultUserZip(store);
    backupTickets.set(ticket, { bytes, status: 'done' });
    return c.json({
      ticket,
      downloadUrl: `/api/users/backup/download/${ticket}`,
      statusUrl: `/api/users/backup/ticket/${ticket}`,
    });
  });

  app.get('/api/users/backup/ticket/:ticket', (c) => {
    const item = backupTickets.get(c.req.param('ticket'));
    if (!item) return c.json({ error: 'Unknown ticket' }, 404);
    return c.json({ status: item.status, bytesWritten: item.bytes.byteLength, done: true });
  });

  app.on('HEAD', '/api/users/backup/download/:ticket', (c) => {
    const item = backupTickets.get(c.req.param('ticket'));
    if (!item) return c.body(null, 404);
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Length': String(item.bytes.byteLength),
      },
    });
  });

  app.get('/api/users/backup/download/:ticket', (c) => {
    const item = backupTickets.get(c.req.param('ticket'));
    if (!item) return c.json({ error: 'Unknown ticket' }, 404);
    const body = new Uint8Array(item.bytes.byteLength);
    body.set(item.bytes);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="default-user.zip"',
      },
    });
  });

  app.post('/api/users/restore-backup/uploads', (c) => {
    const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    restoreUploads.set(uploadId, { chunks: new Map() });
    return c.json({ uploadId });
  });

  app.put('/api/users/restore-backup/uploads/:uploadId/chunks/:offset', async (c) => {
    const sess = restoreUploads.get(c.req.param('uploadId'));
    if (!sess) return c.json({ error: 'Unknown uploadId' }, 404);
    const offset = Number(c.req.param('offset')) || 0;
    const chunk = new Uint8Array(await c.req.arrayBuffer());
    sess.chunks.set(offset, chunk);
    return c.json({ ok: true, offset, bytes: chunk.byteLength });
  });

  app.post('/api/users/restore-backup/uploads/:uploadId/finalize', (c) => {
    const sess = restoreUploads.get(c.req.param('uploadId'));
    if (!sess) return c.json({ error: 'Unknown uploadId' }, 404);
    const ordered = Array.from(sess.chunks.entries()).sort((a, b) => a[0] - b[0]);
    const total = ordered.reduce((acc, [off, buf]) => Math.max(acc, off + buf.byteLength), 0);
    const merged = new Uint8Array(total);
    for (const [off, buf] of ordered) merged.set(buf, off);
    sess.finalized = merged;
    return c.json({ size: merged.byteLength });
  });

  app.delete('/api/users/restore-backup/uploads/:uploadId', (c) => {
    restoreUploads.delete(c.req.param('uploadId'));
    return c.json({ ok: true });
  });

  app.post('/api/users/restore-backup/probe', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { uploadId?: string };
    const sess = body.uploadId ? restoreUploads.get(body.uploadId) : undefined;
    if (!sess?.finalized) return c.json({ error: 'Upload not finalized' }, 400);
    const preview = await previewDefaultUserZip(store, sess.finalized);
    return c.json({
      engineKind: 'fs',
      schemaVersion: 1,
      sourceHandle: 'default-user',
      crossModeRequired: false,
      scratchCredsNeeded: null,
      fileCount: preview.fileCount,
    });
  });

  app.post('/api/users/restore-backup', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { uploadId?: string; mode?: string; selection?: unknown };
    const sess = body.uploadId ? restoreUploads.get(body.uploadId) : undefined;
    if (!sess?.finalized) return c.json({ error: 'Upload not finalized' }, 400);
    const mode = String(body.mode || 'merge').toLowerCase() === 'overwrite' ? 'overwrite' : 'merge';
    const strategy: ConflictStrategy = mode === 'overwrite' ? 'replace-all' : 'merge';
    const result = await importDefaultUserZip(store, sess.finalized, strategy, { selection: body.selection });
    restoreUploads.delete(body.uploadId!);
    return c.json({ ok: true, mode, ...result });
  });

  // Luker Built-in Card-App VFS + History/Rollback (IndexedDB-backed)
  const cardAppPrefix = (charId: string) => `card-app/${charId}/`;
  const cardAppHistoryKey = (charId: string) => `card-app-history::${charId}`;

  app.get('/api/card-app/', (c) => c.json({ ok: true, items: [] }));
  app.get('/api/card-app/:charId/files', async (c) => {
    const charId = c.req.param('charId');
    const prefix = cardAppPrefix(charId);
    const entries = await store.list<string>('vfs');
    const files = entries
      .filter((e) => e.key.startsWith(prefix))
      .map((e) => {
        const rel = e.key.slice(prefix.length);
        if (rel.endsWith('/.dir')) return { path: rel.slice(0, -5), type: 'directory' };
        return { path: rel, type: 'file', size: typeof e.value === 'string' ? e.value.length : 0 };
      });
    return c.json({ files });
  });

  app.get('/api/card-app/:charId/history', async (c) => {
    const charId = c.req.param('charId');
    const history = (await store.get<Array<Record<string, unknown>>>('kv', cardAppHistoryKey(charId))) ?? [];
    return c.json({ commits: history, history });
  });

  app.post('/api/card-app/:charId/mkdir', async (c) => {
    const charId = c.req.param('charId');
    const body = (await c.req.json().catch(() => ({}))) as { path?: string };
    const dirPath = String(body.path || '').replace(/^\/+|\/+$/g, '');
    if (!dirPath || dirPath.includes('..')) return c.json({ error: 'Invalid path' }, 400);
    await store.set('vfs', `${cardAppPrefix(charId)}${dirPath}/.dir`, '');
    return c.json({ ok: true, path: dirPath });
  });

  app.post('/api/card-app/:charId/rename', async (c) => {
    const charId = c.req.param('charId');
    const body = (await c.req.json().catch(() => ({}))) as { from?: string; to?: string; oldPath?: string; newPath?: string };
    const from = String(body.from || body.oldPath || '').replace(/^\/+/, '');
    const to = String(body.to || body.newPath || '').replace(/^\/+/, '');
    if (!from || !to || from.includes('..') || to.includes('..')) return c.json({ error: 'Invalid path' }, 400);
    const val = await store.get<string>('vfs', `${cardAppPrefix(charId)}${from}`);
    if (val === undefined) return c.json({ error: 'Not found' }, 404);
    await store.set('vfs', `${cardAppPrefix(charId)}${to}`, val);
    await store.delete('vfs', `${cardAppPrefix(charId)}${from}`);
    return c.json({ ok: true, from, to });
  });

  app.post('/api/card-app/:charId/rollback', async (c) => {
    const charId = c.req.param('charId');
    const body = (await c.req.json().catch(() => ({}))) as { hash?: string };
    const history = (await store.get<Array<{ hash: string; path: string; content: string }>>('kv', cardAppHistoryKey(charId))) ?? [];
    const hit = history.find((h) => h.hash === body.hash);
    if (!hit) return c.json({ error: 'Snapshot not found' }, 404);
    await store.set('vfs', `${cardAppPrefix(charId)}${hit.path}`, hit.content);
    return c.json({ ok: true, restored: hit.hash, path: hit.path });
  });

  app.get('/api/card-app/:charId/diff/:hash', async (c) => {
    const charId = c.req.param('charId');
    const hash = c.req.param('hash');
    const history = (await store.get<Array<{ hash: string; path: string; content: string; date: string }>>('kv', cardAppHistoryKey(charId))) ?? [];
    const hit = history.find((h) => h.hash === hash);
    if (!hit) return c.json({ error: 'Snapshot not found' }, 404);
    return c.json({ hash: hit.hash, path: hit.path, date: hit.date, diff: hit.content });
  });

  let cardAppSnapSeq = 0;
  app.put('/api/card-app/:charId/*', async (c) => {
    const charId = c.req.param('charId');
    const prefix = `/api/card-app/${charId}/`;
    const relPath = decodeURIComponent(c.req.path.slice(prefix.length)).replace(/^\/+/, '');
    if (!relPath || relPath.includes('..')) return c.json({ error: 'Invalid path' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { content?: string };
    if (typeof body.content !== 'string') return c.json({ error: 'Missing content' }, 400);
    await store.set('vfs', `${cardAppPrefix(charId)}${relPath}`, body.content);
    const history = (await store.get<Array<Record<string, unknown>>>('kv', cardAppHistoryKey(charId))) ?? [];
    cardAppSnapSeq += 1;
    history.unshift({ hash: `snap_${Date.now().toString(36)}_${cardAppSnapSeq}`, path: relPath, content: body.content, date: new Date().toISOString() });
    await store.set('kv', cardAppHistoryKey(charId), history.slice(0, 50));
    return c.json({ ok: true, path: relPath });
  });

  app.delete('/api/card-app/:charId/*', async (c) => {
    const charId = c.req.param('charId');
    const prefix = `/api/card-app/${charId}/`;
    const relPath = decodeURIComponent(c.req.path.slice(prefix.length)).replace(/^\/+/, '');
    if (!relPath || relPath.includes('..')) return c.json({ error: 'Invalid path' }, 400);
    await store.delete('vfs', `${cardAppPrefix(charId)}${relPath}`);
    return c.json({ ok: true, path: relPath });
  });

  app.get('/api/card-app/:charId/*', async (c) => {
    const charId = c.req.param('charId');
    const prefix = `/api/card-app/${charId}/`;
    const relPath = decodeURIComponent(c.req.path.slice(prefix.length)).replace(/^\/+/, '');
    const content = await store.get<string>('vfs', `${cardAppPrefix(charId)}${relPath}`);
    if (content === undefined) return c.json({ error: 'Not found' }, 404);
    return c.json({ path: relPath, content });
  });


  // Native LAN Migration (never 501; standard API contract)
  app.post('/api/users/lan-migration/address', (c) => {
    const origin = typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1';
    return c.json({
      ok: true,
      lanListener: {
        active: true,
        mode: 'smart-bridge',
        addresses: [origin],
      },
    });
  });

  app.post('/api/users/lan-migration/offer', async (c) => {
    const ticket = `lan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const bytes = await exportDefaultUserZip(store);
    backupTickets.set(ticket, { bytes, status: 'done' });
    const origin = typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1';
    const downloadUrl = `/api/users/backup/download/${ticket}`;
    return c.json({
      ok: true,
      ticket,
      url: `${origin}${downloadUrl}`,
      migrationUrl: `${origin}${downloadUrl}`,
      downloadUrl,
      expiresInSeconds: 600,
    });
  });

  app.post('/api/users/lan-migration/import', async (c) => {
    const body = await parseBody<{ url?: string; migrationUrl?: string; link?: string; mode?: string }>(c);
    const targetUrl = String(body.url || body.migrationUrl || body.link || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return c.json({ error: 'Missing or invalid LAN migration URL' }, 400);
    }
    try {
      const resp = await smartFetch(targetUrl, { method: 'GET' });
      if (!resp.ok) {
        return c.json({ error: `LAN migration fetch failed: HTTP ${resp.status}` }, 502);
      }
      const mode = String(body.mode || 'merge').toLowerCase() === 'overwrite' ? 'overwrite' : 'merge';
      const strategy: ConflictStrategy = mode === 'overwrite' ? 'replace-all' : 'merge';
      const result = await importDefaultUserZip(store, resp.bodyBytes, strategy);
      return c.json({ ok: true, mode, transport: resp.transport, ...result });
    } catch (err) {
      return c.json({ error: `LAN migration import failed: ${String(err)}` }, 502);
    }
  });

  // Unified CORS-bridged URL import (characters, presets, skills) via smartFetch
  const handleUrlImport = async (c: Context) => {
    const body = await parseBody<{ url?: string; headers?: Record<string, string> }>(c);
    const url = String(body.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) return c.json({ error: 'Invalid URL' }, 400);
    try {
      const resp = await smartFetch(url, { method: 'GET', headers: body.headers });
      if (!resp.ok) return c.json({ error: `Upstream HTTP ${resp.status}` }, resp.status as 400);
      const ct = resp.headers['content-type'] || 'application/octet-stream';
      const out = new Uint8Array(resp.bodyBytes.byteLength);
      out.set(resp.bodyBytes);
      return new Response(out, {
        status: 200,
        headers: { 'Content-Type': ct, 'X-PureLuker-Transport': resp.transport },
      });
    } catch (err) {
      return c.json({ error: `URL import failed (install a __HOST_BRIDGE__ CORS provider or configure proxy): ${String(err)}` }, 502);
    }
  };
  app.post('/api/content/importURL', handleUrlImport);
  app.post('/api/presets/import-url', handleUrlImport);
  app.post('/api/skills/import-from-url', handleUrlImport);

  // Unified CORS-bridged Media / TTS / Image / Search / Translate / Summarize / Rerank forwarder
  const handleSmartBridgeProxy = async (c: Context) => {
    const body = await parseBody<{
      url?: string;
      endpoint?: string;
      targetUrl?: string;
      method?: string;
      headers?: Record<string, string>;
      payload?: unknown;
      query?: string;
    }>(c);
    let targetUrl = String(body.url || body.endpoint || body.targetUrl || '').trim();
    if (!targetUrl && c.req.path.startsWith('/api/search/') && body.query) {
      targetUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(body.query)}`;
    }
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return c.json({
        ok: true,
        bridged: true,
        route: c.req.path,
        note: tLocale(
          '请提供目标 URL 或配置原生桥接 / 代理服务。',
          'Provide target url/endpoint or configure a __HOST_BRIDGE__ CORS provider / stateless proxy.',
        ),
      });
    }
    // Avoid doomed browser mixed-content / PNA loopback errors from HTTPS pages when no native bridge is active
    const isRemoteHttpsPage =
      typeof globalThis.location !== 'undefined' &&
      globalThis.location.protocol === 'https:' &&
      !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(globalThis.location.hostname || '');
    const hostBridge = (globalThis as Record<string, unknown>).__HOST_BRIDGE__ as
      | { capabilities?: () => { crossOriginHttp?: boolean } }
      | undefined;
    const hasNativeBridge = Boolean(hostBridge?.capabilities?.()?.crossOriginHttp);
    const isLoopbackTarget = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(targetUrl);
    if (isRemoteHttpsPage && !hasNativeBridge && isLoopbackTarget && c.req.path.startsWith('/api/sd/')) {
      const leaf = c.req.path.split('/').pop() || '';
      if (['models', 'schedulers', 'samplers', 'workflows', 'upscalers', 'vaes', 'loras', 'embeddings'].includes(leaf)) {
        return c.json([]);
      }
      if (leaf === 'get-model' || leaf === 'model') {
        return c.text('');
      }
    }
    try {
      const method = (body.method || (body.payload ? 'POST' : 'GET')).toUpperCase();
      const resp = await smartFetch(targetUrl, {
        method,
        headers: {
          ...(body.payload ? { 'Content-Type': 'application/json' } : {}),
          ...(body.headers || {}),
        },
        body: body.payload !== undefined ? (typeof body.payload === 'string' ? body.payload : JSON.stringify(body.payload)) : undefined,
      });
      const ct = resp.headers['content-type'] || 'application/octet-stream';
      const out = new Uint8Array(resp.bodyBytes.byteLength);
      out.set(resp.bodyBytes);
      return new Response(out, {
        status: resp.status,
        headers: { 'Content-Type': ct, 'X-PureLuker-Transport': resp.transport },
      });
    } catch (err) {
      return c.json({ error: `Bridged request failed: ${String(err)}` }, 502);
    }
  };

  for (const p of [
    '/api/sd/*',
    '/api/novelai/*',
    '/api/horde/*',
    '/api/tts/*',
    '/api/edge-tts/*',
    '/api/azure/*',
    '/api/minimax/*',
    '/api/volcengine/*',
    '/api/translate/*',
    '/api/search/*',
    '/api/summarize',
    '/api/classify',
    '/api/vector/rerank',
  ]) {
    app.post(p, handleSmartBridgeProxy);
  }

  // Local frontend Account Settings (Profile, Avatar, Name, Password, Reset, Storage Inspector, Logs, Backup Config)
  interface LocalUserProfile {
    handle: string;
    name: string;
    avatar: string;
    admin: boolean;
    passwordHash: string;
    created: number;
  }
  const DEFAULT_AVATAR_URL = 'img/user-default.png';
  const getLocalProfile = async (): Promise<LocalUserProfile> => {
    const saved = await store.get<Partial<LocalUserProfile>>('kv', 'user_profile');
    return {
      handle: saved?.handle || 'default-user',
      name: saved?.name || 'PureLuker',
      avatar: typeof saved?.avatar === 'string' ? saved.avatar : '',
      admin: saved?.admin !== false,
      passwordHash: typeof saved?.passwordHash === 'string' ? saved.passwordHash : '',
      created: typeof saved?.created === 'number' ? saved.created : Date.now(),
    };
  };
  const toUserViewModel = (p: LocalUserProfile) => ({
    handle: p.handle,
    name: p.name,
    avatar: p.avatar || DEFAULT_AVATAR_URL,
    admin: p.admin,
    enabled: true,
    password: Boolean(p.passwordHash),
    created: p.created,
  });

  app.all('/api/users/me', async (c) => {
    const profile = await getLocalProfile();
    return c.json(toUserViewModel(profile));
  });

  app.post('/api/users/change-avatar', async (c) => {
    const body = await parseBody<{ handle?: string; avatar?: string }>(c);
    const avatar = typeof body.avatar === 'string' ? body.avatar : '';
    if (avatar !== '' && !avatar.startsWith('data:image/')) {
      return c.json({ error: tLocale('头像数据格式无效', 'Invalid avatar data URL') }, 400);
    }
    const profile = await getLocalProfile();
    profile.avatar = avatar;
    await store.set('kv', 'user_profile', profile);
    return c.json({ ok: true, avatar: profile.avatar || DEFAULT_AVATAR_URL });
  });

  app.post('/api/users/change-name', async (c) => {
    const body = await parseBody<{ handle?: string; name?: string }>(c);
    const name = String(body.name || '').trim();
    if (!name) {
      return c.json({ error: tLocale('昵称不能为空', 'Display name is required') }, 400);
    }
    const profile = await getLocalProfile();
    profile.name = name;
    await store.set('kv', 'user_profile', profile);
    return c.json({ ok: true, name });
  });

  app.post('/api/users/change-password', async (c) => {
    const body = await parseBody<{ handle?: string; oldPassword?: string; newPassword?: string }>(c);
    const profile = await getLocalProfile();
    const oldPwd = typeof body.oldPassword === 'string' ? body.oldPassword : '';
    const newPwd = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (profile.passwordHash && oldPwd) {
      const oldHash = await hashLocalPassword(oldPwd);
      if (oldHash !== profile.passwordHash) {
        return c.json({ error: tLocale('当前密码不正确', 'Incorrect current password') }, 403);
      }
    }
    profile.passwordHash = newPwd ? await hashLocalPassword(newPwd) : '';
    await store.set('kv', 'user_profile', profile);
    return c.json({ ok: true, password: Boolean(profile.passwordHash) });
  });

  app.post('/api/users/reset-settings', async (c) => {
    const body = await parseBody<{ handle?: string; password?: string }>(c);
    const profile = await getLocalProfile();
    if (profile.passwordHash) {
      const hash = await hashLocalPassword(String(body.password || ''));
      if (hash !== profile.passwordHash) {
        return c.json({ error: tLocale('密码不正确', 'Incorrect password') }, 403);
      }
    }
    await store.set('kv', 'settings', {});
    return c.json({ ok: true });
  });

  app.post('/api/users/reset-step1', async (c) => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await store.set('kv', 'local_reset_code', { code, createdAt: Date.now() });
    console.info(`[PureLuker] Account reset verification code: ${code}`);
    return c.json({ ok: true, code });
  });

  app.post('/api/users/reset-step2', async (c) => {
    const body = await parseBody<{ password?: string; code?: string }>(c);
    const profile = await getLocalProfile();
    if (profile.passwordHash) {
      const hash = await hashLocalPassword(String(body.password || ''));
      if (hash !== profile.passwordHash) {
        return c.json({ error: tLocale('密码不正确', 'Incorrect password') }, 400);
      }
    }
    const savedCode = await store.get<{ code?: string }>('kv', 'local_reset_code');
    if (!body.code || (savedCode?.code && String(body.code).trim() !== savedCode.code)) {
      return c.json({ error: tLocale('重置验证码无效', 'Invalid reset code') }, 400);
    }
    for (const storeName of STORE_NAMES) {
      await store.clear(storeName);
    }
    return c.json({ ok: true });
  });

  const handleStorageInspect = async (c: Context) => {
    const body = await parseBody<{ path?: string[] }>(c);
    const pathArr = Array.isArray(body.path) ? body.path.map(String) : [];
    const profile = await getLocalProfile();

    const categoryDefs: Array<{
      key: string;
      label: string;
      icon: string;
      stores: StoreName[];
    }> = [
      { key: 'chats', label: 'Chats', icon: 'comment', stores: ['chats', 'groups', 'chat_state'] },
      { key: 'characters', label: 'Characters', icon: 'user', stores: ['characters', 'char_state'] },
      { key: 'worlds', label: 'World Info', icon: 'book', stores: ['worldinfo'] },
      { key: 'images', label: 'Images & Media', icon: 'image', stores: ['avatars', 'backgrounds'] },
      { key: 'attachments', label: 'Attachments', icon: 'paperclip', stores: ['files'] },
      { key: 'presets', label: 'Presets & Themes', icon: 'sliders', stores: ['presets', 'themes', 'quick_replies', 'preset_state'] },
      { key: 'extensions', label: 'Extensions & Skills', icon: 'puzzle-piece', stores: ['vfs', 'skills'] },
      { key: 'vectors', label: 'Vectors', icon: 'brain', stores: ['vectors'] },
      { key: 'backups', label: 'Backups', icon: 'clock-rotate-left', stores: ['backups'] },
      { key: 'other', label: 'Settings & Other', icon: 'box', stores: ['kv', 'state', 'secrets', 'turns'] },
    ];

    if (pathArr.length === 0) {
      const entries = await Promise.all(
        categoryDefs.map(async (cat) => {
          let sizeBytes = 0;
          let childCount = 0;
          for (const st of cat.stores) {
            const list = await store.list(st);
            childCount += list.length;
            for (const item of list) sizeBytes += estimateJsonBytes(item.value);
          }
          return {
            key: cat.key,
            label: cat.label,
            icon: cat.icon,
            kind: 'category',
            sizeBytes,
            mtimeMs: null,
            childCount,
            canDrill: childCount > 0,
            note: null,
          };
        }),
      );
      const usedBytes = entries.reduce((sum, e) => sum + e.sizeBytes, 0);
      return c.json({
        target: { type: 'self', handle: profile.handle },
        quota: { usedBytes, quotaBytes: null, over: false },
        path: [],
        breadcrumbs: [{ label: 'Storage', path: [] }],
        isLeaf: false,
        entries,
      });
    }

    const catKey = pathArr[0]!;
    const cat = categoryDefs.find((d) => d.key === catKey);
    if (!cat) {
      return c.json({ error: { code: 'E_INVALID_PATH', message: `Unknown category: ${catKey}` } }, 400);
    }
    const leafEntries: Array<Record<string, unknown>> = [];
    for (const st of cat.stores) {
      const list = await store.list(st);
      for (const item of list) {
        leafEntries.push({
          key: `${st}/${item.key}`,
          label: item.key,
          icon: 'file',
          kind: 'file',
          sizeBytes: estimateJsonBytes(item.value),
          mtimeMs: null,
          childCount: 0,
          canDrill: false,
          note: st === 'secrets' ? 'sensitive' : null,
        });
      }
    }
    leafEntries.sort((a, b) => Number(b.sizeBytes || 0) - Number(a.sizeBytes || 0));
    return c.json({
      target: { type: 'self', handle: profile.handle },
      quota: null,
      path: [catKey],
      breadcrumbs: [
        { label: 'Storage', path: [] },
        { label: cat.label, path: [catKey] },
      ],
      isLeaf: true,
      entries: leafEntries.slice(0, 200),
    });
  };
  app.post('/api/users/storage/inspect', handleStorageInspect);
  app.post('/api/users/storage/inspect-any', handleStorageInspect);

  app.post('/api/users/logs/get', (c) =>
    c.json({ entries: [], nextId: 1, truncated: false, total: 0 }),
  );
  app.post('/api/users/logs/clear', (c) => c.json({ ok: true }));

  app.post('/api/users/get', async (c) => {
    const profile = await getLocalProfile();
    return c.json([toUserViewModel(profile)]);
  });
  app.post('/api/users/overview', async (c) => {
    const profile = await getLocalProfile();
    return c.json({
      users: [toUserViewModel(profile)],
      totalUsers: 1,
      activeUsers: 1,
      multiUser: false,
    });
  });

  app.post('/api/users/backups/config/get', async (c) => {
    const saved = await store.get<Record<string, unknown>>('kv', 'backup_config');
    return c.json(
      saved ?? {
        common: { numberOfBackups: 10 },
        chat: { enabled: true, maxTotalBackups: 50, throttleInterval: 10000 },
      },
    );
  });
  app.post('/api/users/backups/config/save', async (c) => {
    const body = await parseBody<Record<string, unknown>>(c);
    await store.set('kv', 'backup_config', body);
    return c.json({ ok: true });
  });
  app.post('/api/users/backups/prune', (c) => c.json({ ok: true, pruned: 0, freedBytes: 0 }));

  app.post('/api/users/announcements/me/mark-read', (c) => c.json({ ok: true }));
  app.post('/api/users/import-whitelist/add', async (c) => {
    const body = await parseBody<{ host?: string }>(c);
    const list = (await store.get<string[]>('kv', 'import_whitelist')) ?? [];
    if (body.host && !list.includes(body.host)) {
      list.push(body.host);
      await store.set('kv', 'import_whitelist', list);
    }
    return c.json({ ok: true, hosts: list });
  });
  app.post('/api/users/slugify', async (c) => {
    const body = await parseBody<{ text?: string }>(c);
    const slug = String(body.text || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'user';
    return c.json({ slug });
  });

  // Sync v1 read-only contracts (prevents polling errors in Data/Sync window & localizes unavailable notice)
  app.all('/api/sync/v1/backends', (c) =>
    c.json({
      backends: {},
      running: {},
      schedule: { idleSeconds: 0, pollSeconds: 0 },
      device: { id: 'pureluker-local', name: 'PureLuker' },
      lanListener: null,
    }),
  );
  app.all('/api/sync/v1/categories', (c) => c.json({ categories: [] }));
  app.all('/api/sync/v1/schedule', (c) => c.json({ idleSeconds: 0, pollSeconds: 0 }));
  app.all('/api/sync/v1/availability', (c) =>
    c.json({
      available: false,
      reason: tLocale(
        '纯前端浏览器模式无法开启局域网监听端口，请使用「备份 / 恢复」或连接原生后端。',
        'Pure-frontend browser mode cannot open a LAN sync listener. Use Backup/Restore or connect to a native backend.',
      ),
    }),
  );

  // Built-in Luker/ST extensions + Pure-frontend third-party extensions (IndexedDB VFS)
  const builtinExts = options.builtinExtensions ?? [];
  const discoverExtensions = async (c: Context) => {
    const includeManifests = c.req.query('includeManifests') === 'true';
    const records = await listInstalledExtensions(store);
    const builtInList = builtinExts.map((ext) => ({
      type: 'system',
      name: ext.name,
      ...(includeManifests || ext.manifest ? { manifest: ext.manifest } : {}),
    }));
    const thirdPartyList = records.map((r) => ({
      type: 'local',
      name: `third-party/${r.folder}`,
      display_name: r.manifest.display_name,
      version: r.manifest.version || '0.0.0',
      global: false,
      ...(includeManifests ? { manifest: r.manifest } : {}),
    }));
    return c.json([...builtInList, ...thirdPartyList]);
  };
  app.all('/api/extensions/discover', discoverExtensions);
  app.all('/api/extensions/list', async (c) => c.json(await listInstalledExtensions(store)));

  app.post('/api/extensions/install', async (c) => {
    try {
      const body = await parseBody<{ url?: string; repoUrl?: string; branch?: string; ref?: string }>(c);
      const repoUrl = String(body.url || body.repoUrl || '').trim();
      if (!repoUrl) return c.json({ error: 'Missing extension repository URL' }, 400);
      const record = await installGitHubExtension(store, repoUrl, { ref: body.branch || body.ref });
      return c.json({
        ok: true,
        extensionPath: `scripts/extensions/third-party/${record.folder}`,
        folderName: record.folder,
        display_name: record.manifest.display_name,
        version: record.manifest.version || '0.0.0',
        source: record.source,
        files: record.files.length,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/extensions/update', async (c) => {
    try {
      const body = await parseBody<{ extensionName?: string; name?: string; url?: string; branch?: string }>(c);
      const folder = String(body.extensionName || body.name || '').replace(/^third-party\//, '').trim();
      const existing = folder ? (await listInstalledExtensions(store)).find((r) => r.folder === folder) : undefined;
      const repoUrl = String(body.url || existing?.repoUrl || '').trim();
      if (!repoUrl) return c.json({ error: 'Extension not found in browser registry' }, 404);
      const record = await installGitHubExtension(store, repoUrl, { ref: body.branch || existing?.ref });
      return c.json({
        ok: true,
        isUpToDate: false,
        shortCommitHash: record.ref,
        folderName: record.folder,
        version: record.manifest.version || '0.0.0',
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/api/extensions/delete', async (c) => {
    const body = await parseBody<{ extensionName?: string; name?: string }>(c);
    const ok = await uninstallExtension(store, String(body.extensionName || body.name || ''));
    return c.json({ ok });
  });

  app.all('/api/extensions/version', async (c) => {
    const body = c.req.method === 'GET' ? {} : await parseBody<{ extensionName?: string; name?: string }>(c);
    const target = String(c.req.query('extensionName') || body.extensionName || body.name || '').replace(/^third-party\//, '').trim();
    const record = (await listInstalledExtensions(store)).find((r) => r.folder === target);
    if (!record) return c.json({ isRepo: false, currentBranchName: '', currentCommitHash: '', isUpToDate: true });
    return c.json({
      isRepo: true,
      currentBranchName: record.ref,
      currentCommitHash: record.manifest.version || record.ref,
      remoteUrl: record.repoUrl,
      isUpToDate: true,
    });
  });

  app.get('/scripts/extensions/third-party/*', async (c) => {
    const vfsKey = c.req.path.replace(/^\/+/, '');
    const rec = await store.get<{ content?: string | Uint8Array; contentType?: string } | string>('vfs', vfsKey);
    if (rec === undefined) return c.text('Not Found', 404);
    const mime = (typeof rec === 'object' && rec?.contentType) || inferExtensionMime(vfsKey);
    const payload = typeof rec === 'string' ? rec : rec?.content ?? '';
    if (payload instanceof Uint8Array) {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      return new Response(copy, { status: 200, headers: { 'Content-Type': mime } });
    }
    return new Response(String(payload), { status: 200, headers: { 'Content-Type': mime } });
  });

  // Safe empty responses for read-only discovery endpoints
  for (const entry of READ_ONLY_EMPTY_ROUTES) {
    app.all(entry.prefix, (c) => c.json(entry.payload));
  }

  // Graceful handling for backend-required endpoints (localized, explicit 501 for mutations)
  app.all('/api/*', (c) => {
    const reqPath = c.req.path;
    const matched = matchBackendRequiredCapability(reqPath);
    const reasonText = matched
      ? tLocale(matched.reasonZh, matched.reason)
      : tLocale(
          '该功能需要原生服务端支持，纯前端浏览器模式不可用。',
          'This feature requires a native backend server and is not available in pure-frontend mode.',
        );
    const labelText = matched ? tLocale(matched.labelZh, matched.label) : undefined;
    if (matched && !isReadOnlyMethod(c.req.method)) {
      return c.json(
        {
          error: reasonText,
          code: 'PURELUKER_BACKEND_REQUIRED',
          feature: matched.id,
          label: labelText,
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
      reason: reasonText,
      docsUrl: './docs/#unavailable-features',
    });
  });

  return app;
}

export function canHandlePath(pathname: string): boolean {
  return (
    pathname === '/csrf-token' ||
    pathname === '/version' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/scripts/extensions/third-party/')
  );
}
