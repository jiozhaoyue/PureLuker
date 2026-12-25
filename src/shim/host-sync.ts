export const SNAPSHOT_SCHEMA = 'pureluker-snapshot';
export interface PureSnapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  targetId: string;
  dbName: string;
  exportedAt: string;
  files: Record<string, string>; // VFS path -> base64
}

export interface VfsSyncHandle {
  exportWritableFiles(): Record<string, string | Uint8Array>;
  importWritableFiles(files: Record<string, string>): Promise<number | void>;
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
    for (const [p, val] of Object.entries(rawFiles)) {
      files[p] = typeof val === 'string' ? val : bytesToBase64(val);
    }
    return {
      schema: SNAPSHOT_SCHEMA,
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
    const validated: Record<string, string> = {};
    let imported = 0;
    for (const [p, b64] of Object.entries(snapshot.files)) {
      if (typeof b64 !== 'string') continue;
      // Validate base64 payload before handing it to VFS
      base64ToBytes(b64);
      validated[p] = b64;
      imported += 1;
    }
    await vfs.importWritableFiles(validated);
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

    // Characters (via native /api/characters/all + /api/characters/export -> /api/characters/import)
    try {
      const allRes = await nativeFetch(buildUrl(baseUrl, '/api/characters/all'), {
        method: 'POST',
        headers,
        body: '{}',
      });
      if (allRes.ok) {
        const chars = (await allRes.json()) as Array<{ avatar?: string }>;
        if (Array.isArray(chars)) {
          for (const c of chars) {
            const avatar = typeof c?.avatar === 'string' ? c.avatar.trim() : '';
            if (!avatar) continue;
            try {
              const expRes = await nativeFetch(buildUrl(baseUrl, '/api/characters/export'), {
                method: 'POST',
                headers,
                body: JSON.stringify({ avatar_url: avatar, format: 'png' }),
              });
              if (!expRes.ok) continue;
              const pngBytes = await expRes.arrayBuffer();
              const fd = new FormData();
              fd.append('avatar', new Blob([pngBytes], { type: 'image/png' }), avatar);
              fd.append('file_type', 'png');
              const impRes = await localFetch(new Request('https://pureluker.local/api/characters/import', {
                method: 'POST',
                body: fd,
              }));
              if (impRes.ok) counts.characters += 1;
            } catch (err) {
              errors.push(err instanceof Error ? err.message : `Failed to pull character ${avatar}`);
            }
          }
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to pull characters');
    }

    // OpenAI Presets (embedded in /api/settings/get response as openai_settings / openai_setting_names)
    try {
      const presetRes = await nativeFetch(buildUrl(baseUrl, '/api/settings/get'), { method: 'POST', headers, body: '{}' });
      if (presetRes.ok) {
        const pData = (await presetRes.json()) as { openai_settings?: Array<Record<string, unknown>>; openai_setting_names?: string[] };
        if (Array.isArray(pData.openai_settings) && Array.isArray(pData.openai_setting_names)) {
          for (let i = 0; i < pData.openai_setting_names.length; i++) {
            const name = pData.openai_setting_names[i];
            const preset = pData.openai_settings[i];
            if (!name || !preset || typeof preset !== 'object') continue;
            const saveRes = await localFetch(new Request('https://pureluker.local/api/presets/save', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ apiId: 'openai', name, preset }),
            }));
            if (saveRes.ok) counts.presets += 1;
          }
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to pull presets');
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
        // Push OpenAI presets
        const pSettings = data as { openai_settings?: Array<Record<string, unknown>>; openai_setting_names?: string[] };
        if (Array.isArray(pSettings.openai_settings) && Array.isArray(pSettings.openai_setting_names)) {
          for (let i = 0; i < pSettings.openai_setting_names.length; i++) {
            const name = pSettings.openai_setting_names[i];
            const preset = pSettings.openai_settings[i];
            if (!name || !preset || typeof preset !== 'object') continue;
            const pushPreset = await nativeFetch(buildUrl(baseUrl, '/api/presets/save'), {
              method: 'POST',
              headers,
              body: JSON.stringify({ apiId: 'openai', name, preset }),
            });
            if (pushPreset.ok) counts.presets += 1;
          }
        }
      }
      // Push characters
      const localCharsRes = await localFetch(new Request('https://pureluker.local/api/characters/all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }));
      if (localCharsRes.ok) {
        const chars = (await localCharsRes.json()) as Array<{ avatar?: string }>;
        if (Array.isArray(chars)) {
          for (const c of chars) {
            const avatar = typeof c?.avatar === 'string' ? c.avatar.trim() : '';
            if (!avatar) continue;
            const expRes = await localFetch(new Request('https://pureluker.local/api/characters/export', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ avatar_url: avatar, format: 'png' }),
            }));
            if (!expRes.ok) continue;
            const pngBytes = await expRes.arrayBuffer();
            const fd = new FormData();
            fd.append('avatar', new Blob([pngBytes], { type: 'image/png' }), avatar);
            fd.append('file_type', 'png');
            const impHeaders: Record<string, string> = {};
            if (csrf) impHeaders['X-CSRF-Token'] = csrf;
            if (token) impHeaders.Authorization = `Bearer ${token}`;
            const impRes = await nativeFetch(buildUrl(baseUrl, '/api/characters/import'), {
              method: 'POST',
              headers: impHeaders,
              body: fd,
            });
            if (impRes.ok) counts.characters += 1;
          }
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Failed to push data');
    }

    return { ok: errors.length === 0, hostKind, counts, errors };
  };

  return { exportSnapshot, importSnapshot, pullFromHost, pushToHost };
}
