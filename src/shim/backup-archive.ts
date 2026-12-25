import { strFromU8, strToU8, unzip, zip } from 'fflate';
import {
  OPFS_BACKUP_DIR,
  deleteOpfsBytes,
  listOpfsFiles,
  loadMediaBytes,
  readOpfsBytes,
  resolveMediaBytes,
  storeMediaBytes,
  writeOpfsBytes,
} from './opfs-storage.js';
import { embedCharacterInPng, extractCharacterFromPng, isPngBytes } from './png-card.js';
import { STORE_NAMES, type StorageAdapter, type StoreName } from './store.js';

export interface RecoveryPointRecord {
  id: string;
  createdAt: string;
  format: string;
  storage: 'opfs' | 'idb';
  opfsFile?: string;
  sizeBytes: number;
  zipBytes?: Uint8Array;
}

function zipAsync(files: Record<string, Uint8Array>, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    zip(files, { level }, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

function unzipAsync(zipBytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    unzip(zipBytes, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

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

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return null;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

async function valueToBytes(val: unknown): Promise<Uint8Array> {
  const media = await resolveMediaBytes(val);
  if (media) return media.bytes;
  if (typeof val === 'string') return strToU8(val);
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
  if (relPath === 'manifest.json') return null;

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
          files[`${PREFIX}/settings.json`] = await valueToBytes(value);
        } else if (!key.startsWith('export_ticket::')) {
          files[assertSafeArchivePath(`${PREFIX}/_kv/${key}.json`)] = await valueToBytes(value);
        }
        continue;
      }
      if (store === 'secrets') {
        if (key === 'secrets') {
          files[`${PREFIX}/secrets.json`] = await valueToBytes(value);
        } else {
          files[assertSafeArchivePath(`${PREFIX}/secrets/${key}.json`)] = await valueToBytes(value);
        }
        continue;
      }
      if (store === 'characters') {
        const charName = key.endsWith('.png') ? key : `${key}.png`;
        const avatarMedia = await loadMediaBytes(storage, 'avatars', charName);
        const basePng = avatarMedia && isPngBytes(avatarMedia.bytes) ? avatarMedia.bytes : null;
        const pngBytes =
          value && typeof value === 'object'
            ? embedCharacterInPng(value as Record<string, unknown>, basePng)
            : await valueToBytes(value);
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
        files[assertSafeArchivePath(`${PREFIX}/worlds/${name}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'presets') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/presets/${name}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'themes') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/themes/${name}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'quick_replies') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/QuickReplies/${name}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'groups') {
        const name = key.endsWith('.json') ? key : `${key}.json`;
        files[assertSafeArchivePath(`${PREFIX}/groups/${name}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'backgrounds') {
        files[assertSafeArchivePath(`${PREFIX}/backgrounds/${key}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'avatars') {
        files[assertSafeArchivePath(`${PREFIX}/User Avatars/${key}`)] = await valueToBytes(value);
        continue;
      }
      if (store === 'vfs') {
        const cleanKey = key.startsWith('default-user/') ? key.slice('default-user/'.length) : key;
        files[assertSafeArchivePath(`${PREFIX}/${cleanKey}`)] = await valueToBytes(value);
        continue;
      }
      files[assertSafeArchivePath(`${PREFIX}/${store}/${key}`)] = await valueToBytes(value);
    }
  }

  const fileHashes: Record<string, string> = {};
  for (const [entryPath, entryBytes] of Object.entries(files)) {
    const hash = await sha256Hex(entryBytes);
    if (hash) fileHashes[entryPath] = hash;
  }
  files[`${PREFIX}/manifest.json`] = strToU8(
    JSON.stringify(
      {
        schema: 'pureluker-backup-manifest',
        version: 1,
        createdAt: new Date().toISOString(),
        algorithm: 'SHA-256',
        fileCount: Object.keys(files).length,
        files: fileHashes,
      },
      null,
      2,
    ),
  );

  return zipAsync(files, 6);
}

async function parseZipEntries(zipBytes: Uint8Array): Promise<Array<{ rawPath: string; relPath: string; bytes: Uint8Array }>> {
  const raw = await unzipAsync(zipBytes);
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
  const entries = await parseZipEntries(zipBytes);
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

function normalizeSelectionStores(selection: unknown): Set<StoreName> | null {
  if (!selection) return null;
  const mapCat = (raw: string): StoreName[] => {
    const c = raw.toLowerCase();
    if (c === 'settings') return ['kv'];
    if (c === 'secrets') return ['secrets'];
    if (c === 'characters' || c === 'avatars') return ['characters', 'avatars'];
    if (c === 'chats') return ['chats'];
    if (c === 'worlds' || c === 'worldinfo') return ['worldinfo'];
    if (c === 'presets') return ['presets'];
    if (c === 'themes') return ['themes'];
    if (c === 'quickreplies' || c === 'quick_replies') return ['quick_replies'];
    if (c === 'groups') return ['groups'];
    if (c === 'backgrounds') return ['backgrounds'];
    if (c === 'extensions' || c === 'vfs') return ['vfs'];
    return [];
  };
  const out = new Set<StoreName>();
  if (Array.isArray(selection)) {
    for (const item of selection) {
      if (typeof item === 'string') for (const s of mapCat(item)) out.add(s);
    }
    return out.size > 0 ? out : null;
  }
  if (typeof selection === 'object') {
    for (const [k, v] of Object.entries(selection as Record<string, unknown>)) {
      if (v) for (const s of mapCat(k)) out.add(s);
    }
    return out.size > 0 ? out : null;
  }
  return null;
}

/**
 * Imports a standard SillyTavern / Luker `data/default-user/` ZIP into IndexedDB.
 * Automatically creates a local pre-import recovery ZIP in the `backups` store (raw Uint8Array, zero base64 bloat).
 */
export async function importDefaultUserZip(
  storage: StorageAdapter,
  zipBytes: Uint8Array,
  strategy: ConflictStrategy = 'merge',
  options: { createRecoveryPoint?: boolean; selection?: unknown } = {},
): Promise<ImportResult> {
  const entries = await parseZipEntries(zipBytes);
  const selectedStores = normalizeSelectionStores(options.selection);

  let recoveryId: string | null = null;
  if (options.createRecoveryPoint !== false) {
    const recoveryZip = await exportDefaultUserZip(storage);
    recoveryId = `recovery_${Date.now()}`;
    const opfsFile = `${recoveryId}.zip`;
    const storedInOpfs = await writeOpfsBytes(opfsFile, recoveryZip);
    await storage.set('backups', recoveryId, storedInOpfs
      ? {
          createdAt: new Date().toISOString(),
          format: 'data/default-user.zip',
          storage: 'opfs',
          opfsFile,
          sizeBytes: recoveryZip.byteLength,
        }
      : {
          createdAt: new Date().toISOString(),
          format: 'data/default-user.zip',
          storage: 'idb',
          sizeBytes: recoveryZip.byteLength,
          zipBytes: recoveryZip,
        });
  }

  const touched = new Set<StoreName>();
  for (const item of entries) {
    const t = resolveIncomingTarget(item.relPath);
    if (!t) continue;
    if (selectedStores && !selectedStores.has(t.store)) continue;
    touched.add(t.store);
  }

  if (strategy === 'replace-all') {
    for (const s of STORE_NAMES) {
      if (EXCLUDED_FROM_BACKUP.has(s)) continue;
      if (selectedStores && !selectedStores.has(s)) continue;
      await storage.clear(s);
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
    if (selectedStores && !selectedStores.has(target.store)) continue;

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
        await storeMediaBytes(storage, 'avatars', target.key, item.bytes, 'image/png');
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
      await storeMediaBytes(storage, target.store, target.key, item.bytes);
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

export async function listRecoveryPoints(storage: StorageAdapter): Promise<Array<Omit<RecoveryPointRecord, 'zipBytes'>>> {
  const entries = await storage.list<Omit<RecoveryPointRecord, 'id'>>('backups');
  const opfsFiles = new Set(await listOpfsFiles(OPFS_BACKUP_DIR));
  return entries
    .map(({ key, value }) => ({
      id: key,
      createdAt: value?.createdAt || '',
      format: value?.format || 'data/default-user.zip',
      storage: value?.storage === 'opfs' && value?.opfsFile && opfsFiles.has(value.opfsFile) ? 'opfs' : (value?.storage || 'idb'),
      opfsFile: value?.opfsFile,
      sizeBytes: Number(value?.sizeBytes || 0),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readRecoveryZip(storage: StorageAdapter, recoveryId: string): Promise<Uint8Array | null> {
  const record = await storage.get<Omit<RecoveryPointRecord, 'id'>>('backups', recoveryId);
  if (!record) return null;
  if (record.storage === 'opfs' && record.opfsFile) {
    const bytes = await readOpfsBytes(record.opfsFile, OPFS_BACKUP_DIR);
    if (bytes) return bytes;
  }
  return record.zipBytes instanceof Uint8Array ? record.zipBytes : null;
}

export async function deleteRecoveryPoint(storage: StorageAdapter, recoveryId: string): Promise<boolean> {
  const record = await storage.get<Omit<RecoveryPointRecord, 'id'>>('backups', recoveryId);
  if (!record) return false;
  if (record.storage === 'opfs' && record.opfsFile) {
    await deleteOpfsBytes(record.opfsFile, OPFS_BACKUP_DIR);
  }
  await storage.delete('backups', recoveryId);
  return true;
}
