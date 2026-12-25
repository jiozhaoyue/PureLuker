import { STORE_NAMES, type StorageAdapter, type StoreName } from './store.js';

export const SNAPSHOT_SCHEMA = 'pureluker-snapshot';
export const SNAPSHOT_VERSION = 1;

export interface PureSnapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  version: typeof SNAPSHOT_VERSION;
  targetId: string;
  dbName: string;
  exportedAt: string;
  stores: Partial<Record<StoreName, Array<{ key: string; value: unknown }>>>;
}

export interface HostSyncOptions {
  store: StorageAdapter;
  nativeFetch: typeof fetch;
  targetId: string;
  dbName: string;
  baseUrl?: string;
  token?: string;
}

export interface HostSyncResult {
  ok: boolean;
  hostKind: 'luker' | 'sillytavern' | 'unknown';
  counts: {
    settings: number;
    characters: number;
    worldinfo: number;
    presets: number;
  };
  errors: string[];
}

export interface HostSyncApi {
  exportSnapshot(stores?: readonly StoreName[]): Promise<PureSnapshot>;
  importSnapshot(snapshot: PureSnapshot): Promise<{ imported: number }>;
  pullFromHost(override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult>;
  pushToHost(override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult>;
}

function buildUrl(baseUrl: string | undefined, apiPath: string): string {
  const rel = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (!baseUrl || !baseUrl.trim()) return rel;
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return `${trimmed}${rel}`;
}

async function fetchHostCsrf(
  nativeFetch: typeof fetch,
  baseUrl: string | undefined,
  token: string | undefined,
): Promise<string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await nativeFetch(buildUrl(baseUrl, '/csrf-token'), { method: 'GET', headers, cache: 'no-store' });
    if (!res.ok) return '';
    const data = (await res.json().catch(() => null)) as { token?: string } | null;
    return typeof data?.token === 'string' ? data.token : '';
  } catch {
    return '';
  }
}

async function detectHostKind(
  nativeFetch: typeof fetch,
  baseUrl: string | undefined,
  token: string | undefined,
): Promise<'luker' | 'sillytavern' | 'unknown'> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await nativeFetch(buildUrl(baseUrl, '/api/sync/health'), { method: 'GET', headers, cache: 'no-store' });
    if (res.ok) return 'luker';
  } catch {
    // ignore
  }
  try {
    const res = await nativeFetch(buildUrl(baseUrl, '/version'), { method: 'GET', headers, cache: 'no-store' });
    if (res.ok) return 'sillytavern';
  } catch {
    // ignore
  }
  return 'unknown';
}

function makeHeaders(csrfToken: string, bearerToken: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
  return headers;
}

/**
 * Thin parasitic sync glue between browser IndexedDB and same-origin Luker / SillyTavern backends.
 * Offline cross-host archive conversion is intentionally delegated to external archive tools.
 */
export function createHostSyncApi(options: HostSyncOptions): HostSyncApi {
  const { store, nativeFetch, targetId, dbName } = options;

  const exportSnapshot = async (stores: readonly StoreName[] = STORE_NAMES): Promise<PureSnapshot> => {
    const out: PureSnapshot['stores'] = {};
    for (const name of stores) {
      out[name] = await store.list(name);
    }
    return {
      schema: SNAPSHOT_SCHEMA,
      version: SNAPSHOT_VERSION,
      targetId,
      dbName,
      exportedAt: new Date().toISOString(),
      stores: out,
    };
  };

  const importSnapshot = async (snapshot: PureSnapshot): Promise<{ imported: number }> => {
    if (!snapshot || snapshot.schema !== SNAPSHOT_SCHEMA || typeof snapshot.stores !== 'object') {
      throw new Error(`Invalid snapshot: expected schema "${SNAPSHOT_SCHEMA}".`);
    }
    let imported = 0;
    for (const name of STORE_NAMES) {
      const entries = snapshot.stores[name];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry.key !== 'string') continue;
        await store.set(name, entry.key, entry.value);
        imported += 1;
      }
    }
    return { imported };
  };

  const pullFromHost = async (override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult> => {
    const baseUrl = override?.baseUrl ?? options.baseUrl;
    const token = override?.token ?? options.token;
    const [hostKind, csrf] = await Promise.all([
      detectHostKind(nativeFetch, baseUrl, token),
      fetchHostCsrf(nativeFetch, baseUrl, token),
    ]);
    const headers = makeHeaders(csrf, token);
    const counts = { settings: 0, characters: 0, worldinfo: 0, presets: 0 };
    const errors: string[] = [];

    // 1. Settings & presets & worldinfo names
    let worldNames: string[] = [];
    try {
      const res = await nativeFetch(buildUrl(baseUrl, '/api/settings/get'), {
        method: 'POST',
        headers,
        body: '{}',
      });
      if (!res.ok) throw new Error(`POST /api/settings/get HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, unknown>;
      if (typeof data.settings === 'string') {
        const parsed = JSON.parse(data.settings) as Record<string, unknown>;
        await store.set('kv', 'settings', parsed);
        counts.settings = 1;
      } else if (data.settings && typeof data.settings === 'object') {
        await store.set('kv', 'settings', data.settings);
        counts.settings = 1;
      }
      if (Array.isArray(data.world_names)) {
        worldNames = data.world_names.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      }
      if (Array.isArray(data.openai_setting_names) && Array.isArray(data.openai_settings)) {
        for (let i = 0; i < data.openai_setting_names.length; i++) {
          const name = String(data.openai_setting_names[i] || '').trim();
          if (!name) continue;
          const raw = data.openai_settings[i];
          const val = typeof raw === 'string' ? JSON.parse(raw) : raw;
          await store.set('presets', name, val);
          counts.presets += 1;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to pull settings');
    }

    // 2. Characters list
    try {
      const res = await nativeFetch(buildUrl(baseUrl, '/api/characters/all'), {
        method: 'POST',
        headers,
        body: '{}',
      });
      if (!res.ok) throw new Error(`POST /api/characters/all HTTP ${res.status}`);
      const chars = (await res.json()) as Array<Record<string, unknown>>;
      if (Array.isArray(chars)) {
        for (const ch of chars) {
          const key = String(ch?.avatar || ch?.name || '').trim();
          if (!key) continue;
          await store.set('characters', key, ch);
          counts.characters += 1;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to pull characters');
    }

    // 3. World Info entries
    for (const name of worldNames) {
      try {
        const res = await nativeFetch(buildUrl(baseUrl, '/api/worldinfo/get'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ name }),
        });
        if (!res.ok) throw new Error(`POST /api/worldinfo/get (${name}) HTTP ${res.status}`);
        const wi = await res.json();
        await store.set('worldinfo', name, wi);
        counts.worldinfo += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to pull worldinfo ${name}`);
      }
    }

    return { ok: errors.length === 0, hostKind, counts, errors };
  };

  const pushToHost = async (override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult> => {
    const baseUrl = override?.baseUrl ?? options.baseUrl;
    const token = override?.token ?? options.token;
    const [hostKind, csrf] = await Promise.all([
      detectHostKind(nativeFetch, baseUrl, token),
      fetchHostCsrf(nativeFetch, baseUrl, token),
    ]);
    const headers = makeHeaders(csrf, token);
    const counts = { settings: 0, characters: 0, worldinfo: 0, presets: 0 };
    const errors: string[] = [];

    // 1. Settings
    const settings = await store.get<Record<string, unknown>>('kv', 'settings');
    if (settings && typeof settings === 'object') {
      try {
        const res = await nativeFetch(buildUrl(baseUrl, '/api/settings/save'), {
          method: 'POST',
          headers,
          body: JSON.stringify(settings),
        });
        if (!res.ok) throw new Error(`POST /api/settings/save HTTP ${res.status}`);
        counts.settings = 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Failed to push settings');
      }
    }

    // 2. World Info (category-level endpoint supported by both Luker & ST)
    const worlds = await store.list<Record<string, unknown>>('worldinfo');
    for (const entry of worlds) {
      try {
        const res = await nativeFetch(buildUrl(baseUrl, '/api/worldinfo/edit'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: entry.key, data: entry.value }),
        });
        if (!res.ok) throw new Error(`POST /api/worldinfo/edit (${entry.key}) HTTP ${res.status}`);
        counts.worldinfo += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to push worldinfo ${entry.key}`);
      }
    }

    // 3. Characters (Luker & ST both accept /api/characters/edit for existing entries)
    const chars = await store.list<Record<string, unknown>>('characters');
    for (const entry of chars) {
      try {
        const res = await nativeFetch(buildUrl(baseUrl, '/api/characters/edit'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...(entry.value || {}), avatar_url: entry.key }),
        });
        if (!res.ok) throw new Error(`POST /api/characters/edit (${entry.key}) HTTP ${res.status}`);
        counts.characters += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to push character ${entry.key}`);
      }
    }

    return { ok: errors.length === 0, hostKind, counts, errors };
  };

  return { exportSnapshot, importSnapshot, pullFromHost, pushToHost };
}
