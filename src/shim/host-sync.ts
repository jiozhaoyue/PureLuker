export const SNAPSHOT_SCHEMA = 'pureluker-vfs-snapshot';
export const SNAPSHOT_VERSION = 2;

export interface PureSnapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  version: typeof SNAPSHOT_VERSION;
  targetId: string;
  dbName: string;
  exportedAt: string;
  files: Record<string, string>; // VFS path -> base64
}

export interface VfsSyncHandle {
  exportWritableFiles(): Record<string, Uint8Array>;
  importWritableFiles(files: Record<string, Uint8Array>): Promise<void>;
}

export interface HostSyncOptions {
  getVfs: () => Promise<VfsSyncHandle>;
  localFetch: (req: Request) => Promise<Response>;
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
  exportSnapshot(): Promise<PureSnapshot>;
  importSnapshot(snapshot: PureSnapshot): Promise<{ imported: number }>;
  pullFromHost(override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult>;
  pushToHost(override?: { baseUrl?: string; token?: string }): Promise<HostSyncResult>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function buildUrl(baseUrl: string | undefined, apiPath: string): string {
  const rel = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (!baseUrl || !baseUrl.trim()) return rel;
  return `${baseUrl.trim().replace(/\/+$/, '')}${rel}`;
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
  } catch {}
  try {
    const res = await nativeFetch(buildUrl(baseUrl, '/version'), { method: 'GET', headers, cache: 'no-store' });
    if (res.ok) return 'sillytavern';
  } catch {}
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
 * VFS-native snapshot export/import and thin host sync between in-browser real backend
 * and a remote Luker / SillyTavern host.
 */
export function createHostSyncApi(options: HostSyncOptions): HostSyncApi {
  const { getVfs, localFetch, nativeFetch, targetId, dbName } = options;

  const exportSnapshot = async (): Promise<PureSnapshot> => {
    const vfs = await getVfs();
    const rawFiles = vfs.exportWritableFiles();
    const files: Record<string, string> = {};
    for (const [p, bytes] of Object.entries(rawFiles)) {
      files[p] = bytesToBase64(bytes);
    }
    return {
      schema: SNAPSHOT_SCHEMA,
      version: SNAPSHOT_VERSION,
      targetId,
      dbName,
      exportedAt: new Date().toISOString(),
      files,
    };
  };

  const importSnapshot = async (snapshot: PureSnapshot): Promise<{ imported: number }> => {
    if (!snapshot || snapshot.schema !== SNAPSHOT_SCHEMA || typeof snapshot.files !== 'object') {
      throw new Error(`Invalid snapshot: expected schema "${SNAPSHOT_SCHEMA}".`);
    }
    const vfs = await getVfs();
    const decoded: Record<string, Uint8Array> = {};
    let imported = 0;
    for (const [p, b64] of Object.entries(snapshot.files)) {
      if (typeof b64 !== 'string') continue;
      decoded[p] = base64ToBytes(b64);
      imported += 1;
    }
    await vfs.importWritableFiles(decoded);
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

    let worldNames: string[] = [];
    try {
      const res = await nativeFetch(buildUrl(baseUrl, '/api/settings/get'), { method: 'POST', headers, body: '{}' });
      if (!res.ok) throw new Error(`POST /api/settings/get HTTP ${res.status}`);
      const data = (await res.json()) as Record<string, unknown>;
      const settingsObj = typeof data.settings === 'string' ? JSON.parse(data.settings) : data.settings;
      if (settingsObj && typeof settingsObj === 'object') {
        const saveRes = await localFetch(new Request('https://pureluker.local/api/settings/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(settingsObj),
        }));
        if (saveRes.ok) counts.settings = 1;
      }
      if (Array.isArray(data.world_names)) {
        worldNames = data.world_names.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to pull settings');
    }

    for (const name of worldNames) {
      try {
        const res = await nativeFetch(buildUrl(baseUrl, '/api/worldinfo/get'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ name }),
        });
        if (!res.ok) throw new Error(`POST /api/worldinfo/get (${name}) HTTP ${res.status}`);
        const wi = await res.json();
        const saveRes = await localFetch(new Request('https://pureluker.local/api/worldinfo/edit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, data: wi }),
        }));
        if (saveRes.ok) counts.worldinfo += 1;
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

    try {
      const localRes = await localFetch(new Request('https://pureluker.local/api/settings/get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }));
      if (localRes.ok) {
        const data = (await localRes.json()) as Record<string, unknown>;
        const settingsObj = typeof data.settings === 'string' ? JSON.parse(data.settings) : data.settings;
        if (settingsObj && typeof settingsObj === 'object') {
          const pushRes = await nativeFetch(buildUrl(baseUrl, '/api/settings/save'), {
            method: 'POST',
            headers,
            body: JSON.stringify(settingsObj),
          });
          if (!pushRes.ok) throw new Error(`POST /api/settings/save HTTP ${pushRes.status}`);
          counts.settings = 1;
        }
        const worldNames = Array.isArray(data.world_names) ? data.world_names.filter((v): v is string => typeof v === 'string') : [];
        for (const name of worldNames) {
          const wiRes = await localFetch(new Request('https://pureluker.local/api/worldinfo/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
          }));
          if (!wiRes.ok) continue;
          const wi = await wiRes.json();
          const pushWi = await nativeFetch(buildUrl(baseUrl, '/api/worldinfo/edit'), {
            method: 'POST',
            headers,
            body: JSON.stringify({ name, data: wi }),
          });
          if (pushWi.ok) counts.worldinfo += 1;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to push data');
    }

    return { ok: errors.length === 0, hostKind, counts, errors };
  };

  return { exportSnapshot, importSnapshot, pullFromHost, pushToHost };
}
