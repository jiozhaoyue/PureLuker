import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { embedCharacterInPng, extractCharacterFromPng, isPngBytes } from './png-card.js';
import { STORE_NAMES, type StorageAdapter, type StoreName } from './store.js';

export type ConflictStrategy = 'merge' | 'skip' | 'replace-module' | 'replace-all';

export interface ImportPreview {
  added: number;
  conflicts: number;
  conflictKeys: string[];
  storesTouched: StoreName[];
  fileCount: number;
}

export interface ImportResult {
  recoveryId: string | null;
  imported: number;
  skipped: number;
  storesTouched: StoreName[];
}

const EXCLUDED_FROM_BACKUP = new Set<StoreName>(['backups']);
const PREFIX = 'data/default-user';

export function assertSafeArchivePath(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes('..') || norm.includes('\0') || /^[a-zA-Z]:/.test(norm)) {
    throw new Error(`Unsafe archive path rejected: ${p}`);
  }
  return norm;
}

function stripHostPrefix(rawPath: string): string {
  const safe = assertSafeArchivePath(rawPath);
  if (safe.startsWith('data/default-user/')) return safe.slice('data/default-user/'.length);
  if (safe.startsWith('default-user/')) return safe.slice('default-user/'.length);
  return safe;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',')[1] : b64;
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function valueToBytes(val: unknown): Uint8Array {
  if (val instanceof Uint8Array) return val;
  if (typeof val === 'string') {
    if (val.startsWith('data:') && val.includes(';base64,')) {
      try { return base64ToBytes(val); } catch {}
    }
    return strToU8(val);
  }
  return strToU8(JSON.stringify(val, null, 2));
}

function chatValueToJsonl(val: unknown): string {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    return val.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n');
  }
  return JSON.stringify(val);
}

function jsonlToChatArray(text: string): unknown[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return { mes: l }; }
    });
}

function resolveIncomingTarget(relPath: string): { store: StoreName; key: string; kind: 'json' | 'jsonl' | 'png_char' | 'binary' | 'text' } | null {
  if (!relPath || relPath.endsWith('/')) return null;

  if (relPath === 'settings.json') return { store: 'kv', key: 'settings', kind: 'json' };
  if (relPath === 'secrets.json') return { store: 'secrets', key: 'secrets', kind: 'json' };

  const slash = relPath.indexOf('/');
  if (slash === -1) {
    return { store: 'vfs', key: `default-user/${relPath}`, kind: relPath.endsWith('.json') ? 'json' : 'text' };
  }
  const top = relPath.slice(0, slash);
  const rest = relPath.slice(slash + 1);
  if (!rest) return null;

  switch (top) {
    case 'characters':
      return {
        store: 'characters',
        key: rest,
        kind: rest.toLowerCase().endsWith('.png') ? 'png_char' : 'json',
      };
    case 'chats': {
      const idx = rest.indexOf('/');
      const chatKey = idx !== -1 ? `${rest.slice(0, idx)}::${rest.slice(idx + 1)}` : `default::${rest}`;
      return { store: 'chats', key: chatKey, kind: 'jsonl' };
    }
    case 'worlds':
      return { store: 'worldinfo', key: rest.replace(/\.json$/i, ''), kind: 'json' };
    case 'presets':
      return { store: 'presets', key: rest.replace(/\.json$/i, ''), kind: 'json' };
    case 'themes':
      return { store: 'themes', key: rest.replace(/\.json$/i, ''), kind: 'json' };
    case 'QuickReplies':
      return { store: 'quick_replies', key: rest.replace(/\.json$/i, ''), kind: 'json' };
    case 'groups':
      return { store: 'groups', key: rest.replace(/\.json$/i, ''), kind: 'json' };
    case 'backgrounds':
      return { store: 'backgrounds', key: rest, kind: 'binary' };
    case 'User Avatars':
      return { store: 'avatars', key: rest, kind: 'binary' };
    default:
      return {
        store: 'vfs',
        key: `default-user/${relPath}`,
        kind: /\.(png|jpe?g|webp|gif|ico|woff2?|mp3|ogg|wav|mp4|webm)$/i.test(rest) ? 'binary' : 'text',
      };
  }
}

/**
 * Exports IndexedDB state directly as a standard SillyTavern / Luker `data/default-user/` ZIP.
 */
export async function exportDefaultUserZip(
  storage: StorageAdapter,
  options: { stores?: StoreName[] } = {},
): Promise<Uint8Array> {
  const targetStores = (options.stores ?? STORE_NAMES.filter((s) => !EXCLUDED_FROM_BACKUP.has(s))) as StoreName[];
  const files: Record<string, Uint8Array> = {};

  for (const store of targetStores) {
    const entries = await storage.list(store);
    for (const { key, value } of entries) {
      if (store === 'kv') {
        if (key === 'settings') {
          files[`${PREFIX}/settings.json`] = valueToBytes(value);
        } else if (!key.startsWith('export_ticket::')) {
          files[assertSafeArchivePath(`${PREFIX}/_kv/${key}.json`)] = valueToBytes(value);
        }
        continue;
      }
      if (store === 'secrets') {
        if (key === 'secrets') {
          files[`${PREFIX}/secrets.json`] = valueToBytes(value);
        } else {
          files[assertSafeArchivePath(`${PREFIX}/secrets/${key}.json`)] = valueToBytes(value);
        }
        continue;
      }
      if (store === 'characters') {
        const charName = key.endsWith('.png') ? key : `${key}.png`;
        const existingAvatar = await storage.get<unknown>('avatars', charName);
        let basePng: Uint8Array | null = null;
        if (existingAvatar instanceof Uint8Array && isPngBytes(existingAvatar)) {
          basePng = existingAvatar;
        } else if (typeof existingAvatar === 'string' && existingAvatar.includes('base64,')) {
          try {
            const decoded = base64ToBytes(existingAvatar);
            if (isPngBytes(decoded)) basePng = decoded;
          } catch {}
        }
        const pngBytes =
          value && typeof value === 'object'
            ? embedCharacterInPng(value as Record<string, unknown>, basePng)
            : valueToBytes(value);
        files[assertSafeArchivePath(`${PREFIX}/characters/${charName}`)] = pngBytes;
        continue;
      }
      if (store === 'chats') {
        const sep = key.indexOf('::');
        const rel = sep !== -1 ? `${key.slice(0, sep)}/${key.slice(sep + 2)}` : `default/${key}`;
        const fileRel = rel.endsWith('.jsonl') ? rel : `${rel}.jsonl`;
        files[assertSafeArchivePath(`${PREFIX}/chats/${fileRel}`)] = strToU8(chatValueToJsonl(value));
        continue;
      }
      if (store === 'worldinfo') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/worlds/${name}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'presets') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/presets/${name}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'themes') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/themes/${name}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'quick_replies') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/QuickReplies/${name}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'groups') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/groups/${name}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'backgrounds') {
        files[assertSafeArchivePath(`${PREFIX}/backgrounds/${key}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'avatars') {
        files[assertSafeArchivePath(`${PREFIX}/User Avatars/${key}`)] = valueToBytes(value);
        continue;
      }
      if (store === 'vfs') {
        const cleanKey = key.startsWith('default-user/') ? key.slice('default-user/'.length) : key;
        files[assertSafeArchivePath(`${PREFIX}/${cleanKey}`)] = valueToBytes(value);
        continue;
      }
      files[assertSafeArchivePath(`${PREFIX}/${store}/${key}`)] = valueToBytes(value);
    }
  }

  return zipSync(files, { level: 6 });
}

function parseZipEntries(zipBytes: Uint8Array): Array<{ rawPath: string; relPath: string; bytes: Uint8Array }> {
  const raw = unzipSync(zipBytes);
  const seen = new Set<string>();
  const out: Array<{ rawPath: string; relPath: string; bytes: Uint8Array }> = [];
  for (const [rawPath, bytes] of Object.entries(raw)) {
    if (rawPath.endsWith('/')) continue;
    const relPath = stripHostPrefix(rawPath);
    const lower = relPath.toLowerCase();
    if (seen.has(lower)) {
      throw new Error(`Duplicate or case-conflicting archive path: ${rawPath}`);
    }
    seen.add(lower);
    out.push({ rawPath, relPath, bytes });
  }
  return out;
}

export async function previewDefaultUserZip(
  storage: StorageAdapter,
  zipBytes: Uint8Array,
): Promise<ImportPreview> {
  const entries = parseZipEntries(zipBytes);
  let added = 0;
  let conflicts = 0;
  const conflictKeys: string[] = [];
  const storesTouched = new Set<StoreName>();

  for (const item of entries) {
    const target = resolveIncomingTarget(item.relPath);
    if (!target) continue;
    storesTouched.add(target.store);
    const existing = await storage.get(target.store, target.key);
    if (existing !== undefined) {
      conflicts++;
      conflictKeys.push(`${target.store}/${target.key}`);
    } else {
      added++;
    }
  }

  return {
    added,
    conflicts,
    conflictKeys,
    storesTouched: Array.from(storesTouched),
    fileCount: entries.length,
  };
}

/**
 * Imports a standard SillyTavern / Luker `data/default-user/` ZIP into IndexedDB.
 * Automatically creates a local pre-import recovery ZIP in the `backups` store.
 */
export async function importDefaultUserZip(
  storage: StorageAdapter,
  zipBytes: Uint8Array,
  strategy: ConflictStrategy = 'merge',
  options: { createRecoveryPoint?: boolean } = {},
): Promise<ImportResult> {
  const entries = parseZipEntries(zipBytes);

  let recoveryId: string | null = null;
  if (options.createRecoveryPoint !== false) {
    const recoveryZip = await exportDefaultUserZip(storage);
    recoveryId = `recovery_${Date.now()}`;
    await storage.set('backups', recoveryId, {
      createdAt: new Date().toISOString(),
      format: 'data/default-user.zip',
      zipBase64: bytesToBase64(recoveryZip),
    });
  }

  const touched = new Set<StoreName>();
  for (const item of entries) {
    const t = resolveIncomingTarget(item.relPath);
    if (t) touched.add(t.store);
  }

  if (strategy === 'replace-all') {
    for (const s of STORE_NAMES) {
      if (!EXCLUDED_FROM_BACKUP.has(s)) await storage.clear(s);
    }
  } else if (strategy === 'replace-module') {
    for (const s of touched) {
      if (!EXCLUDED_FROM_BACKUP.has(s)) await storage.clear(s);
    }
  }

  let imported = 0;
  let skipped = 0;

  for (const item of entries) {
    const target = resolveIncomingTarget(item.relPath);
    if (!target) continue;

    if (strategy === 'skip') {
      const existing = await storage.get(target.store, target.key);
      if (existing !== undefined) {
        skipped++;
        continue;
      }
    }

    if (target.kind === 'png_char') {
      if (isPngBytes(item.bytes)) {
        const extracted = extractCharacterFromPng(item.bytes) ?? {
          name: target.key.replace(/\.png$/i, ''),
          avatar: target.key,
        };
        await storage.set('characters', target.key, extracted);
        await storage.set('avatars', target.key, `data:image/png;base64,${bytesToBase64(item.bytes)}`);
      } else {
        await storage.set('characters', target.key, JSON.parse(strFromU8(item.bytes)));
      }
    } else if (target.kind === 'jsonl') {
      await storage.set(target.store, target.key, jsonlToChatArray(strFromU8(item.bytes)));
    } else if (target.kind === 'json') {
      const text = strFromU8(item.bytes);
      try {
        await storage.set(target.store, target.key, JSON.parse(text));
      } catch {
        await storage.set(target.store, target.key, text);
      }
    } else if (target.kind === 'binary') {
      await storage.set(target.store, target.key, `data:application/octet-stream;base64,${bytesToBase64(item.bytes)}`);
    } else {
      await storage.set(target.store, target.key, strFromU8(item.bytes));
    }

    imported++;
  }

  return {
    recoveryId,
    imported,
    skipped,
    storesTouched: Array.from(touched),
  };
}
