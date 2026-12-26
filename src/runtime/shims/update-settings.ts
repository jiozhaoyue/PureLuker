import storage from 'node-persist';

const UPDATE_SETTINGS_KEY = 'luker:update-settings:v1';

export type UpdateRing = 'release' | 'prerelease' | 'dev' | 'pages-auto' | 'local-fs';

export interface UpdateSettings {
  ring: UpdateRing | null;
  updatedAt: number | null;
}

export interface SavedUpdateSettings {
  ring: UpdateRing;
  updatedAt: number;
}

export const VALID_UPDATE_RINGS = Object.freeze([
  'release',
  'prerelease',
  'dev',
  'pages-auto',
  'local-fs',
] as const);

export const DEFAULT_ONBOARDING_RING: UpdateRing = 'pages-auto';

const RING_ALIASES: Record<string, UpdateRing> = {
  release: 'release',
  prerelease: 'prerelease',
  dev: 'dev',
  'pages-auto': 'pages-auto',
  pages: 'pages-auto',
  auto: 'pages-auto',
  'local-fs': 'local-fs',
  local: 'local-fs',
  fs: 'local-fs',
  offline: 'local-fs',
};

export function normalizeUpdateRing(value: unknown): UpdateRing | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  return RING_ALIASES[normalized] ?? null;
}

export function detectDefaultBrowserUpdateRing(): UpdateRing {
  try {
    const g = globalThis as Record<string, any>;
    if (g.__PL_SINGLEFILE_VFS__ || g.location?.protocol === 'file:') {
      return 'local-fs';
    }
    if (g.location?.protocol === 'http:' || g.location?.protocol === 'https:') {
      return 'pages-auto';
    }
  } catch {}
  return 'local-fs';
}

export async function getUpdateSettings(): Promise<UpdateSettings> {
  const stored = (await storage.getItem(UPDATE_SETTINGS_KEY)) as { ring?: unknown; updatedAt?: unknown } | undefined;
  const ring = normalizeUpdateRing(stored?.ring);
  if (ring === null) {
    return { ring: null, updatedAt: null };
  }
  const updatedAt = typeof stored?.updatedAt === 'number' && Number.isFinite(stored.updatedAt)
    ? stored.updatedAt
    : null;
  return { ring, updatedAt };
}

export async function getUpdateRing(): Promise<UpdateRing | null> {
  const settings = await getUpdateSettings();
  return settings.ring;
}

export async function saveUpdateRing(ring: unknown): Promise<SavedUpdateSettings> {
  const normalized = normalizeUpdateRing(ring);
  if (normalized === null) {
    throw new Error(`Invalid update ring: ${String(ring)}`);
  }
  const payload: SavedUpdateSettings = {
    ring: normalized,
    updatedAt: Date.now(),
  };
  await storage.setItem(UPDATE_SETTINGS_KEY, payload);
  return payload;
}
