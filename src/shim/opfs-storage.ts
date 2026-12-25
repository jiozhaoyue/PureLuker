import type { StorageAdapter, StoreName } from './store.js';

/**
 * Origin Private File System (OPFS) helper with full read/write/list/delete lifecycle
 * plus binary media storage helpers that eliminate IndexedDB base64 bloat.
 * Silently degrades to IndexedDB raw Uint8Array when OPFS is unavailable.
 */
export const OPFS_BACKUP_DIR = 'pureluker-backups';
export const OPFS_MEDIA_DIR = 'pureluker-media';
const MEDIA_OPFS_THRESHOLD_BYTES = 256 * 1024;

export interface StoredMediaPointer {
  storage: 'opfs' | 'idb';
  opfsFile?: string;
  bytes?: Uint8Array;
  mime: string;
  sizeBytes: number;
  updatedAt: number;
}

function sanitizeFileName(name: string): string {
  const clean = String(name || '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (!clean || clean === '.' || clean === '..') {
    throw new Error(`Invalid OPFS filename: ${name}`);
  }
  return clean;
}

async function getOpfsDir(dirName: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const storage = typeof navigator !== 'undefined' ? (navigator as any).storage : undefined;
    if (!storage || typeof storage.getDirectory !== 'function') return null;
    const root = (await storage.getDirectory()) as FileSystemDirectoryHandle;
    return await root.getDirectoryHandle(dirName, { create });
  } catch {
    return null;
  }
}

export async function writeOpfsBytes(
  fileName: string,
  bytes: Uint8Array,
  dirName = OPFS_BACKUP_DIR,
): Promise<boolean> {
  const dir = await getOpfsDir(dirName, true);
  if (!dir) return false;
  try {
    const handle = await dir.getFileHandle(sanitizeFileName(fileName), { create: true });
    const writable = await (handle as any).createWritable();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await writable.write(copy);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function readOpfsBytes(
  fileName: string,
  dirName = OPFS_BACKUP_DIR,
): Promise<Uint8Array | null> {
  const dir = await getOpfsDir(dirName, false);
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(sanitizeFileName(fileName), { create: false });
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export async function deleteOpfsBytes(
  fileName: string,
  dirName = OPFS_BACKUP_DIR,
): Promise<boolean> {
  const dir = await getOpfsDir(dirName, false);
  if (!dir) return false;
  try {
    await dir.removeEntry(sanitizeFileName(fileName));
    return true;
  } catch {
    return false;
  }
}

export async function listOpfsFiles(dirName = OPFS_BACKUP_DIR): Promise<string[]> {
  const dir = await getOpfsDir(dirName, false);
  if (!dir) return [];
  try {
    const entries = (dir as any).keys?.();
    if (!entries) return [];
    const names: string[] = [];
    for await (const name of entries) names.push(String(name));
    return names.sort();
  } catch {
    return [];
  }
}

function inferMimeFromName(name: string, fallback = 'application/octet-stream'): string {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  return fallback;
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(String(dataUrl || '').trim());
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';
  try {
    if (isBase64) {
      if (typeof Buffer !== 'undefined') {
        return { bytes: new Uint8Array(Buffer.from(payload, 'base64')), mime };
      }
      const bin = atob(payload);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return { bytes: out, mime };
    }
    return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), mime };
  } catch {
    return null;
  }
}

function isMediaPointer(val: unknown): val is StoredMediaPointer {
  return Boolean(
    val &&
      typeof val === 'object' &&
      ((val as StoredMediaPointer).storage === 'opfs' || (val as StoredMediaPointer).storage === 'idb'),
  );
}

/**
 * Stores binary media without base64 bloat:
 * - >= 256 KB prefers OPFS (`pureluker-media/`) with a tiny IndexedDB pointer.
 * - Smaller files or OPFS-unavailable environments store raw Uint8Array in IndexedDB.
 */
export async function storeMediaBytes(
  storage: StorageAdapter,
  storeName: StoreName,
  key: string,
  bytes: Uint8Array,
  mime?: string,
): Promise<StoredMediaPointer> {
  const resolvedMime = mime || inferMimeFromName(key);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const updatedAt = Date.now();

  if (copy.byteLength >= MEDIA_OPFS_THRESHOLD_BYTES) {
    const opfsFile = sanitizeFileName(`${storeName}_${key}`);
    const wrote = await writeOpfsBytes(opfsFile, copy, OPFS_MEDIA_DIR);
    if (wrote) {
      const ptr: StoredMediaPointer = {
        storage: 'opfs',
        opfsFile,
        mime: resolvedMime,
        sizeBytes: copy.byteLength,
        updatedAt,
      };
      await storage.set(storeName, key, ptr);
      return ptr;
    }
  }

  const record: StoredMediaPointer = {
    storage: 'idb',
    bytes: copy,
    mime: resolvedMime,
    sizeBytes: copy.byteLength,
    updatedAt,
  };
  await storage.set(storeName, key, record);
  return record;
}

export async function storeMediaInput(
  storage: StorageAdapter,
  storeName: StoreName,
  key: string,
  raw: unknown,
): Promise<void> {
  if (raw instanceof Uint8Array) {
    await storeMediaBytes(storage, storeName, key, raw, inferMimeFromName(key));
    return;
  }
  if (typeof raw === 'string') {
    const decoded = dataUrlToBytes(raw);
    if (decoded) {
      await storeMediaBytes(storage, storeName, key, decoded.bytes, decoded.mime);
      return;
    }
  }
  await storage.set(storeName, key, raw ?? '');
}

/**
 * Loads media bytes transparently from OPFS pointers, raw IndexedDB Uint8Array,
 * or legacy `{ dataUrl }` / `data:...;base64,...` records.
 */
export async function resolveMediaBytes(val: unknown): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!val) return null;
  if (val instanceof Uint8Array) {
    return { bytes: val, mime: 'application/octet-stream' };
  }
  if (isMediaPointer(val)) {
    if (val.storage === 'opfs' && val.opfsFile) {
      const bytes = await readOpfsBytes(val.opfsFile, OPFS_MEDIA_DIR);
      if (bytes) return { bytes, mime: val.mime || 'application/octet-stream' };
    }
    if (val.bytes instanceof Uint8Array) {
      return { bytes: val.bytes, mime: val.mime || 'application/octet-stream' };
    }
    return null;
  }
  if (typeof val === 'string') {
    return dataUrlToBytes(val);
  }
  if (typeof val === 'object' && typeof (val as { dataUrl?: unknown }).dataUrl === 'string') {
    return dataUrlToBytes((val as { dataUrl: string }).dataUrl);
  }
  return null;
}

export async function loadMediaBytes(
  storage: StorageAdapter,
  storeName: StoreName,
  key: string,
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const val = await storage.get<unknown>(storeName, key);
  return resolveMediaBytes(val);
}

export async function deleteMediaEntry(
  storage: StorageAdapter,
  storeName: StoreName,
  key: string,
): Promise<void> {
  const existing = await storage.get<unknown>(storeName, key);
  if (isMediaPointer(existing) && existing.storage === 'opfs' && existing.opfsFile) {
    await deleteOpfsBytes(existing.opfsFile, OPFS_MEDIA_DIR);
  }
  await storage.delete(storeName, key);
}

export async function copyMediaEntry(
  storage: StorageAdapter,
  storeName: StoreName,
  srcKey: string,
  dstKey: string,
): Promise<boolean> {
  const existing = await storage.get<unknown>(storeName, srcKey);
  if (existing === undefined) return false;
  const resolved = await resolveMediaBytes(existing);
  if (resolved) {
    await storeMediaBytes(storage, storeName, dstKey, resolved.bytes, resolved.mime);
  } else {
    await storage.set(storeName, dstKey, existing);
  }
  return true;
}
