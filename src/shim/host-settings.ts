import { HOST_MODE_STORAGE_KEY, type HostMode, parseHostMode } from './host-mode.js';

export const HOST_SETTINGS_STORAGE_KEY = 'pureluker.host_settings';
export const CORS_PROXY_URL_STORAGE_KEY = 'pureluker_cors_proxy_url';
export const CORS_PROXY_KEY_STORAGE_KEY = 'pureluker_cors_proxy_key';
export const SETTINGS_HASH_PREFIX = 'pl-settings=';
export const SETTINGS_SCHEMA_VERSION = 1;

export interface HostSettings {
  schemaVersion: number;
  instanceUrl: string;
  hostMode: HostMode;
  allowedOrigins: string[];
  proxyUrl: string;
  proxyKey: string;
}

export const DEFAULT_HOST_SETTINGS: HostSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  instanceUrl: 'https://jiozhaoyue.github.io/PureLuker/',
  hostMode: 'pure',
  allowedOrigins: ['http://127.0.0.1:8000', 'http://localhost:8000'],
  proxyUrl: '',
  proxyKey: '',
};

export function normalizeInstanceUrl(raw: string | null | undefined): string {
  const candidate = String(raw || '').trim() || DEFAULT_HOST_SETTINGS.instanceUrl;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return DEFAULT_HOST_SETTINGS.instanceUrl;
    u.hash = '';
    u.search = '';
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    return u.toString();
  } catch {
    return DEFAULT_HOST_SETTINGS.instanceUrl;
  }
}

export function normalizeOrigin(raw: string | null | undefined): string | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const u = new URL(text.includes('://') ? text : `http://${text}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function normalizeAllowedOrigins(input: unknown): string[] {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const norm = normalizeOrigin(typeof item === 'string' ? item : String(item || ''));
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function parseAllowedOriginsText(raw: string): string[] {
  const lines = String(raw || '')
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return normalizeAllowedOrigins(lines);
}

export function isOriginAllowed(origin: string, allowedOrigins: string[]): boolean {
  const norm = normalizeOrigin(origin);
  if (!norm) return false;
  return allowedOrigins.some((entry) => normalizeOrigin(entry) === norm);
}

export function coerceHostSettings(partial: Partial<HostSettings> | null | undefined): HostSettings {
  const p = partial && typeof partial === 'object' ? partial : {};
  const allowedOrigins = Array.isArray(p.allowedOrigins)
    ? normalizeAllowedOrigins(p.allowedOrigins)
    : [...DEFAULT_HOST_SETTINGS.allowedOrigins];
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    instanceUrl: normalizeInstanceUrl(typeof p.instanceUrl === 'string' ? p.instanceUrl : DEFAULT_HOST_SETTINGS.instanceUrl),
    hostMode: parseHostMode(p.hostMode) || DEFAULT_HOST_SETTINGS.hostMode,
    allowedOrigins,
    proxyUrl: typeof p.proxyUrl === 'string' ? p.proxyUrl.trim() : '',
    proxyKey: typeof p.proxyKey === 'string' ? p.proxyKey.trim() : '',
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/**
 * Reads unified settings while reusing existing `pureluker.host_mode`,
 * `pureluker_cors_proxy_url`, and `pureluker_cors_proxy_key` storage keys.
 */
export function readHostSettings(storage?: StorageLike | null): HostSettings {
  let blob: Partial<HostSettings> = {};
  try {
    const raw = storage?.getItem(HOST_SETTINGS_STORAGE_KEY);
    if (raw) blob = JSON.parse(raw) as Partial<HostSettings>;
  } catch {
    blob = {};
  }
  const modeFromKey = parseHostMode(storage?.getItem(HOST_MODE_STORAGE_KEY));
  const proxyUrlFromKey = storage?.getItem(CORS_PROXY_URL_STORAGE_KEY);
  const proxyKeyFromKey = storage?.getItem(CORS_PROXY_KEY_STORAGE_KEY);
  return coerceHostSettings({
    ...blob,
    hostMode: modeFromKey || blob.hostMode || DEFAULT_HOST_SETTINGS.hostMode,
    proxyUrl: proxyUrlFromKey ?? blob.proxyUrl ?? '',
    proxyKey: proxyKeyFromKey ?? blob.proxyKey ?? '',
  });
}

export function writeHostSettings(settings: HostSettings, storage?: StorageLike | null): HostSettings {
  const clean = coerceHostSettings(settings);
  if (!storage) return clean;
  try {
    storage.setItem(HOST_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    storage.setItem(HOST_MODE_STORAGE_KEY, clean.hostMode);
    if (clean.proxyUrl) storage.setItem(CORS_PROXY_URL_STORAGE_KEY, clean.proxyUrl);
    else storage.removeItem?.(CORS_PROXY_URL_STORAGE_KEY);
    if (clean.proxyKey) storage.setItem(CORS_PROXY_KEY_STORAGE_KEY, clean.proxyKey);
    else storage.removeItem?.(CORS_PROXY_KEY_STORAGE_KEY);
  } catch {
    // ignore storage quota/privacy errors
  }
  return clean;
}

export function encodeSettingsHash(settings: HostSettings): string {
  const json = JSON.stringify(coerceHostSettings(settings));
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#${SETTINGS_HASH_PREFIX}${b64}`;
}

export function decodeSettingsHash(hash: string): HostSettings | null {
  try {
    const cleanHash = String(hash || '').replace(/^#/, '');
    if (!cleanHash.startsWith(SETTINGS_HASH_PREFIX)) return null;
    const b64url = cleanHash.slice(SETTINGS_HASH_PREFIX.length);
    const padLen = (4 - (b64url.length % 4)) % 4;
    const b64 = (b64url + '='.repeat(padLen)).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<HostSettings>;
    return coerceHostSettings(parsed);
  } catch {
    return null;
  }
}
