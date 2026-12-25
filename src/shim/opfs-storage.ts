/**
 * Optional Origin Private File System (OPFS) helper for storing large binary backups
 * without bloating IndexedDB. Silently degrades when OPFS is unavailable.
 */
const BACKUP_DIR = 'pureluker-backups';

function sanitizeFileName(name: string): string {
  const clean = String(name || '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (!clean || clean === '.' || clean === '..') {
    throw new Error(`Invalid OPFS filename: ${name}`);
  }
  return clean;
}

async function getBackupDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const storage = typeof navigator !== 'undefined' ? (navigator as any).storage : undefined;
    if (!storage || typeof storage.getDirectory !== 'function') return null;
    const root = (await storage.getDirectory()) as FileSystemDirectoryHandle;
    return await root.getDirectoryHandle(BACKUP_DIR, { create });
  } catch {
    return null;
  }
}

export async function writeOpfsBytes(fileName: string, bytes: Uint8Array): Promise<boolean> {
  const dir = await getBackupDir(true);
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

export async function readOpfsBytes(fileName: string): Promise<Uint8Array | null> {
  const dir = await getBackupDir(false);
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(sanitizeFileName(fileName), { create: false });
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}
