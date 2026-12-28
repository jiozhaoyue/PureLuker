import { Buffer } from 'buffer';
import { EventEmitter } from 'events';
import { openDB, type IDBPDatabase } from 'idb';
import * as path from '../shims/path.js';
import { Readable, Writable } from '../shims/stream.js';
import { VfsVault, VAULT_META_KEY, type VaultMetaRecord, type EncryptedEntryRecord, type PlaintextEntryPayload, type VaultStatus } from './vault.js';

export interface VfsMeta {
  mtimeMs: number;
  birthtimeMs: number;
  mode: number;
}

interface PersistedEntry {
  path: string;
  kind: 'file' | 'dir' | 'tombstone';
  bytes?: Uint8Array;
  mtimeMs: number;
  birthtimeMs: number;
}

function makeFsError(code: string, message: string, p?: string): NodeJS.ErrnoException {
  const err = new Error(`${code}: ${message}${p ? `, '${p}'` : ''}`) as NodeJS.ErrnoException;
  err.code = code;
  if (p) err.path = p;
  return err;
}

class VfsDirent {
  constructor(public name: string, private _isDir: boolean, public parentPath = '') {}
  isFile(): boolean { return !this._isDir; }
  isDirectory(): boolean { return this._isDir; }
  isSymbolicLink(): boolean { return false; }
  isBlockDevice(): boolean { return false; }
  isCharacterDevice(): boolean { return false; }
  isFIFO(): boolean { return false; }
  isSocket(): boolean { return false; }
  get path(): string { return this.parentPath; }
}

class VfsStats {
  size: number;
  mode: number;
  mtimeMs: number;
  birthtimeMs: number;
  ctimeMs: number;
  atimeMs: number;
  mtime: Date;
  birthtime: Date;
  ctime: Date;
  atime: Date;
  dev = 1;
  ino = 1;
  nlink = 1;
  uid = 1000;
  gid = 1000;
  rdev = 0;
  blksize = 4096;
  blocks: number;
  private _isDir: boolean;

  constructor(isDir: boolean, size: number, meta: VfsMeta) {
    this._isDir = isDir;
    this.size = size;
    this.mode = meta.mode || (isDir ? 0o040755 : 0o100644);
    this.mtimeMs = meta.mtimeMs;
    this.birthtimeMs = meta.birthtimeMs;
    this.ctimeMs = meta.mtimeMs;
    this.atimeMs = meta.mtimeMs;
    this.mtime = new Date(meta.mtimeMs);
    this.birthtime = new Date(meta.birthtimeMs);
    this.ctime = new Date(meta.mtimeMs);
    this.atime = new Date(meta.mtimeMs);
    this.blocks = Math.ceil(size / 512);
  }
  isFile(): boolean { return !this._isDir; }
  isDirectory(): boolean { return this._isDir; }
  isSymbolicLink(): boolean { return false; }
  isBlockDevice(): boolean { return false; }
  isCharacterDevice(): boolean { return false; }
  isFIFO(): boolean { return false; }
  isSocket(): boolean { return false; }
}

export class PureLukerVfs {
  private baseFiles = new Map<string, Uint8Array>();
  private baseDirs = new Set<string>(['/', '/app', '/tmp', '/app/data']);
  private overlayFiles = new Map<string, Uint8Array>();
  private overlayDirs = new Set<string>();
  private tombstones = new Set<string>();
  private metas = new Map<string, VfsMeta>();
  private dirtyVersions = new Map<string, number>();
  private writeSeq = 0;
  private db: IDBPDatabase | null = null;
  private dbName = 'pureluker';
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private flushRetryCount = 0;
  private flushPromise: Promise<void> | null = null;
  private lastFlushError: string | null = null;
  private lifecycleHooked = false;
  private fds = new Map<number, { path: string; pos: number; flags: string }>();
  private nextFd = 10;
  private vault = new VfsVault();

  norm(p: string | URL | Buffer): string {
    let s = '';
    if ((p as any) instanceof URL) s = decodeURIComponent((p as URL).pathname);
    else if (Buffer.isBuffer(p) || p instanceof Uint8Array) s = Buffer.from(p).toString('utf8');
    else s = String(p || '');
    const resolved = path.resolve(s);
    return resolved.length > 1 && resolved.endsWith('/') ? resolved.slice(0, -1) : resolved;
  }

  private ensureParentDirs(absPath: string, target: Set<string>): void {
    let cur = path.dirname(absPath);
    while (cur && !target.has(cur)) {
      target.add(cur);
      if (cur === '/') break;
      cur = path.dirname(cur);
    }
  }

  mountReadOnlyFiles(files: Record<string, Uint8Array | string>): void {
    const now = Date.now();
    for (const [rawPath, content] of Object.entries(files)) {
      const p = this.norm(rawPath);
      const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
      this.baseFiles.set(p, bytes);
      this.ensureParentDirs(p, this.baseDirs);
      if (!this.metas.has(p)) this.metas.set(p, { mtimeMs: now, birthtimeMs: now, mode: 0o100644 });
    }
  }

  async hydrate(dbName = 'pureluker', openDbFn: typeof openDB = openDB): Promise<void> {
    this.dbName = dbName;
    if (typeof indexedDB === 'undefined' && openDbFn === openDB) return;
    try {
      this.db = await openDbFn(dbName, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('vfs')) {
            db.createObjectStore('vfs', { keyPath: 'path' });
          }
        },
      });
      this.lastFlushError = null;
      this.hookBrowserLifecycleFlush();
      const rawEntries = (await this.db.getAll('vfs')) as Array<PersistedEntry | VaultMetaRecord | EncryptedEntryRecord>;
      const vaultMeta = rawEntries.find((e) => e.path === VAULT_META_KEY && (e as any).kind === 'vault-meta') as VaultMetaRecord | undefined;
      if (vaultMeta) {
        this.vault.loadMeta(vaultMeta);
        this.overlayFiles.clear();
        this.overlayDirs.clear();
        this.tombstones.clear();
        return;
      }
      this.vault.loadMeta(null);
      for (const raw of rawEntries) {
        if ((raw as any).kind === 'enc' || (raw as any).kind === 'vault-meta') continue;
        this.applyHydratedEntry(raw as PersistedEntry);
      }
    } catch (err) {
      this.db = null;
      this.lastFlushError = err instanceof Error ? err.message : String(err);
      console.warn('[PureLuker VFS] IndexedDB hydrate fallback to memory-only:', err);
    }
  }

  private hookBrowserLifecycleFlush(): void {
    if (this.lifecycleHooked) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    this.lifecycleHooked = true;
    const onHiddenOrLeave = () => {
      void this.flush();
    };
    window.addEventListener('pagehide', onHiddenOrLeave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHiddenOrLeave();
    });
  }

  getHealth(): { persistence: 'indexeddb' | 'memory-fallback'; pendingWrites: number; lastError: string | null } {
    return {
      persistence: this.db ? 'indexeddb' : 'memory-fallback',
      pendingWrites: this.dirtyVersions.size,
      lastError: this.lastFlushError,
    };
  }

  private markDirty(p: string): void {
    if (p.startsWith('/tmp')) return;
    this.writeSeq += 1;
    this.dirtyVersions.set(p, this.writeSeq);
    if (!this.db) return;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 30);
  }

  async flush(): Promise<void> {
    if (!this.db || this.dirtyVersions.size === 0) return;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushRetryTimer) {
      clearTimeout(this.flushRetryTimer);
      this.flushRetryTimer = null;
    }
    if (this.flushPromise) {
      await this.flushPromise;
      if (this.dirtyVersions.size === 0) return;
    }
    const batch = Array.from(this.dirtyVersions.entries());
    const run = async () => {
      if (!this.db) return;
      const vaultStatus = this.vault.getStatus();
      if (vaultStatus === 'locked') return;
      if (vaultStatus === 'unlocked') {
        const prepared: Array<{ op: 'put'; rec: EncryptedEntryRecord } | { op: 'delete'; key: string }> = [];
        for (const [p] of batch) {
          if (this.tombstones.has(p)) {
            const rec = await this.vault.encryptEntry({ path: p, kind: 'tombstone', mtimeMs: Date.now(), birthtimeMs: Date.now() });
            prepared.push({ op: 'put', rec });
          } else if (this.overlayFiles.has(p)) {
            const meta = this.metas.get(p) || { mtimeMs: Date.now(), birthtimeMs: Date.now(), mode: 0o100644 };
            const rec = await this.vault.encryptEntry({
              path: p,
              kind: 'file',
              bytes: this.overlayFiles.get(p),
              mtimeMs: meta.mtimeMs,
              birthtimeMs: meta.birthtimeMs,
            });
            prepared.push({ op: 'put', rec });
          } else if (this.overlayDirs.has(p)) {
            const meta = this.metas.get(p) || { mtimeMs: Date.now(), birthtimeMs: Date.now(), mode: 0o040755 };
            const rec = await this.vault.encryptEntry({ path: p, kind: 'dir', mtimeMs: meta.mtimeMs, birthtimeMs: meta.birthtimeMs });
            prepared.push({ op: 'put', rec });
          } else {
            const key = await this.vault.hashPath(p);
            prepared.push({ op: 'delete', key });
          }
        }
        const tx = this.db.transaction('vfs', 'readwrite');
        const store = tx.objectStore('vfs');
        for (const item of prepared) {
          if (item.op === 'put') await store.put(item.rec);
          else await store.delete(item.key);
        }
        await tx.done;
      } else {
        const tx = this.db.transaction('vfs', 'readwrite');
        const store = tx.objectStore('vfs');
        for (const [p] of batch) {
          if (this.tombstones.has(p)) {
            await store.put({ path: p, kind: 'tombstone', mtimeMs: Date.now(), birthtimeMs: Date.now() } satisfies PersistedEntry);
          } else if (this.overlayFiles.has(p)) {
            const meta = this.metas.get(p) || { mtimeMs: Date.now(), birthtimeMs: Date.now(), mode: 0o100644 };
            await store.put({
              path: p,
              kind: 'file',
              bytes: this.overlayFiles.get(p),
              mtimeMs: meta.mtimeMs,
              birthtimeMs: meta.birthtimeMs,
            } satisfies PersistedEntry);
          } else if (this.overlayDirs.has(p)) {
            const meta = this.metas.get(p) || { mtimeMs: Date.now(), birthtimeMs: Date.now(), mode: 0o040755 };
            await store.put({ path: p, kind: 'dir', mtimeMs: meta.mtimeMs, birthtimeMs: meta.birthtimeMs } satisfies PersistedEntry);
          } else {
            await store.delete(p);
          }
        }
        await tx.done;
      }
      // Clear only entries whose write version has not advanced during async flush
      for (const [p, ver] of batch) {
        if (this.dirtyVersions.get(p) === ver) {
          this.dirtyVersions.delete(p);
        }
      }
      this.flushRetryCount = 0;
      this.lastFlushError = null;
    };
    this.flushPromise = run().catch((err) => {
      this.lastFlushError = err instanceof Error ? err.message : String(err);
      this.flushRetryCount = Math.min(this.flushRetryCount + 1, 6);
      const delay = Math.min(5000, 150 * (2 ** (this.flushRetryCount - 1)));
      if (this.dirtyVersions.size > 0 && !this.flushRetryTimer) {
        this.flushRetryTimer = setTimeout(() => {
          this.flushRetryTimer = null;
          void this.flush();
        }, delay);
      }
      if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        globalThis.dispatchEvent(new CustomEvent('pureluker:vfs-flush-error', {
          detail: { error: this.lastFlushError, pendingWrites: this.dirtyVersions.size },
        }));
      }
      console.warn('[PureLuker VFS] IndexedDB flush failed (dirty paths retained for retry):', err);
    }).finally(() => {
      this.flushPromise = null;
    });
    await this.flushPromise;
  }


  private applyHydratedEntry(e: PlaintextEntryPayload): void {
    const p = this.norm(e.path);
    if (e.kind === 'tombstone') {
      this.tombstones.add(p);
      this.overlayFiles.delete(p);
      this.overlayDirs.delete(p);
    } else if (e.kind === 'dir') {
      this.tombstones.delete(p);
      this.overlayDirs.add(p);
      this.ensureParentDirs(p, this.overlayDirs);
      this.metas.set(p, { mtimeMs: e.mtimeMs, birthtimeMs: e.birthtimeMs, mode: 0o040755 });
    } else if (e.kind === 'file' && e.bytes) {
      this.tombstones.delete(p);
      this.overlayFiles.set(p, e.bytes instanceof Uint8Array ? e.bytes : new Uint8Array(e.bytes));
      this.ensureParentDirs(p, this.overlayDirs);
      this.metas.set(p, { mtimeMs: e.mtimeMs, birthtimeMs: e.birthtimeMs, mode: 0o100644 });
    }
  }

  getVaultStatus(): VaultStatus {
    return this.vault.getStatus();
  }

  private collectCurrentPlaintextEntries(): PlaintextEntryPayload[] {
    const out: PlaintextEntryPayload[] = [];
    const now = Date.now();
    for (const p of this.tombstones) {
      out.push({ path: p, kind: 'tombstone', mtimeMs: now, birthtimeMs: now });
    }
    for (const p of this.overlayDirs) {
      if (this.tombstones.has(p)) continue;
      const meta = this.metas.get(p) || { mtimeMs: now, birthtimeMs: now, mode: 0o040755 };
      out.push({ path: p, kind: 'dir', mtimeMs: meta.mtimeMs, birthtimeMs: meta.birthtimeMs });
    }
    for (const [p, bytes] of this.overlayFiles.entries()) {
      if (this.tombstones.has(p)) continue;
      const meta = this.metas.get(p) || { mtimeMs: now, birthtimeMs: now, mode: 0o100644 };
      out.push({ path: p, kind: 'file', bytes, mtimeMs: meta.mtimeMs, birthtimeMs: meta.birthtimeMs });
    }
    return out;
  }

  async enableVault(passphrase: string): Promise<void> {
    if (this.vault.getStatus() !== 'disabled') {
      throw new Error('Vault is already enabled');
    }
    await this.flush();
    const meta = await this.vault.createNew(passphrase);
    if (!this.db) return;
    const entries = this.collectCurrentPlaintextEntries();
    const encrypted: EncryptedEntryRecord[] = [];
    for (const entry of entries) {
      encrypted.push(await this.vault.encryptEntry(entry));
    }
    const tx = this.db.transaction('vfs', 'readwrite');
    const store = tx.objectStore('vfs');
    await store.clear();
    await store.put(meta);
    for (const rec of encrypted) {
      await store.put(rec);
    }
    await tx.done;
    this.dirtyVersions.clear();
  }

  async unlockVault(passphrase: string): Promise<void> {
    if (this.vault.getStatus() !== 'locked') return;
    await this.vault.unlock(passphrase);
    if (!this.db) return;
    const rawEntries = (await this.db.getAll('vfs')) as Array<PersistedEntry | VaultMetaRecord | EncryptedEntryRecord>;
    this.overlayFiles.clear();
    this.overlayDirs.clear();
    this.tombstones.clear();
    for (const raw of rawEntries) {
      if ((raw as any).kind === 'enc') {
        const plain = await this.vault.decryptEntry(raw as EncryptedEntryRecord);
        this.applyHydratedEntry(plain);
      }
    }
  }

  async lockVault(): Promise<void> {
    if (this.vault.getStatus() !== 'unlocked') return;
    await this.flush();
    this.vault.clearMemory();
    this.overlayFiles.clear();
    this.overlayDirs.clear();
    this.tombstones.clear();
    this.dirtyVersions.clear();
  }

  async changeVaultPassphrase(oldPassphrase: string, newPassphrase: string): Promise<void> {
    if (this.vault.getStatus() === 'disabled') {
      throw new Error('Vault is not enabled');
    }
    const updatedMeta = await this.vault.changePassphrase(oldPassphrase, newPassphrase);
    if (!this.db) return;
    const tx = this.db.transaction('vfs', 'readwrite');
    await tx.objectStore('vfs').put(updatedMeta);
    await tx.done;
  }

  async disableVault(passphrase: string): Promise<void> {
    if (this.vault.getStatus() !== 'unlocked') {
      throw new Error('Vault must be unlocked before disabling');
    }
    const ok = await this.vault.verifyPassphrase(passphrase);
    if (!ok) {
      throw new Error('Invalid vault passphrase');
    }
    await this.flush();
    const entries = this.collectCurrentPlaintextEntries();
    if (this.db) {
      const tx = this.db.transaction('vfs', 'readwrite');
      const store = tx.objectStore('vfs');
      await store.clear();
      for (const e of entries) {
        await store.put(e satisfies PersistedEntry);
      }
      await tx.done;
    }
    this.vault.loadMeta(null);
    this.dirtyVersions.clear();
  }

  async wipeVault(): Promise<void> {
    if (this.db) {
      const tx = this.db.transaction('vfs', 'readwrite');
      await tx.objectStore('vfs').clear();
      await tx.done;
    }
    this.vault.loadMeta(null);
    this.overlayFiles.clear();
    this.overlayDirs.clear();
    this.tombstones.clear();
    this.dirtyVersions.clear();
  }

  private hasFile(p: string): boolean {
    if (this.tombstones.has(p)) return false;
    return this.overlayFiles.has(p) || this.baseFiles.has(p);
  }

  private getFileBytes(p: string): Uint8Array | undefined {
    if (this.tombstones.has(p)) return undefined;
    return this.overlayFiles.get(p) ?? this.baseFiles.get(p);
  }

  private hasDir(p: string): boolean {
    if (p === '/') return true;
    if (this.tombstones.has(p)) return false;
    return this.overlayDirs.has(p) || this.baseDirs.has(p);
  }

  existsSync(rawPath: any): boolean {
    const p = this.norm(rawPath);
    return this.hasFile(p) || this.hasDir(p);
  }

  statSync(rawPath: any, opts?: { throwIfNoEntry?: boolean }): VfsStats | undefined {
    const p = this.norm(rawPath);
    const bytes = this.getFileBytes(p);
    const now = Date.now();
    if (bytes !== undefined) {
      const meta = this.metas.get(p) || { mtimeMs: now, birthtimeMs: now, mode: 0o100644 };
      return new VfsStats(false, bytes.byteLength, meta);
    }
    if (this.hasDir(p)) {
      const meta = this.metas.get(p) || { mtimeMs: now, birthtimeMs: now, mode: 0o040755 };
      return new VfsStats(true, 0, meta);
    }
    if (opts?.throwIfNoEntry === false) return undefined;
    throw makeFsError('ENOENT', 'no such file or directory', p);
  }

  lstatSync(rawPath: any, opts?: { throwIfNoEntry?: boolean }): VfsStats | undefined {
    return this.statSync(rawPath, opts);
  }

  readFileSync(rawPath: any, opts?: any): any {
    const p = this.norm(rawPath);
    const bytes = this.getFileBytes(p);
    if (bytes === undefined) {
      if (this.hasDir(p)) throw makeFsError('EISDIR', 'illegal operation on a directory', p);
      throw makeFsError('ENOENT', 'no such file or directory', p);
    }
    const enc = typeof opts === 'string' ? opts : opts?.encoding;
    const buf = Buffer.from(bytes);
    return enc ? buf.toString(enc) : buf;
  }

  writeFileSync(rawPath: any, data: any, opts?: any): void {
    const p = this.norm(rawPath);
    const parent = path.dirname(p);
    if (!this.hasDir(parent)) {
      throw makeFsError('ENOENT', 'no such file or directory', p);
    }
    const enc = typeof opts === 'string' ? opts : opts?.encoding;
    let u8: Uint8Array;
    if (typeof data === 'string') u8 = Buffer.from(data, enc || 'utf8');
    else if (data instanceof Uint8Array) u8 = new Uint8Array(data);
    else if (ArrayBuffer.isView(data)) u8 = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    else u8 = Buffer.from(String(data ?? ''), 'utf8');
    const now = Date.now();
    const prev = this.metas.get(p);
    this.tombstones.delete(p);
    this.overlayDirs.delete(p);
    this.overlayFiles.set(p, u8);
    this.metas.set(p, { mtimeMs: now, birthtimeMs: prev?.birthtimeMs ?? now, mode: 0o100644 });
    this.markDirty(p);
  }

  appendFileSync(rawPath: any, data: any, opts?: any): void {
    const p = this.norm(rawPath);
    const enc = typeof opts === 'string' ? opts : opts?.encoding;
    const extra = typeof data === 'string' ? Buffer.from(data, enc || 'utf8') : Buffer.from(data);
    const existing = this.getFileBytes(p);
    if (existing) {
      this.writeFileSync(p, Buffer.concat([existing, extra]));
    } else {
      this.writeFileSync(p, extra);
    }
  }

  mkdirSync(rawPath: any, opts?: { recursive?: boolean; mode?: number } | number): string | undefined {
    const p = this.norm(rawPath);
    const recursive = typeof opts === 'object' && Boolean(opts?.recursive);
    if (this.hasDir(p)) {
      if (recursive) return undefined;
      throw makeFsError('EEXIST', 'file already exists', p);
    }
    if (this.hasFile(p)) throw makeFsError('EEXIST', 'file already exists', p);
    const parent = path.dirname(p);
    if (!this.hasDir(parent)) {
      if (!recursive) throw makeFsError('ENOENT', 'no such file or directory', p);
      this.mkdirSync(parent, { recursive: true });
    }
    const now = Date.now();
    this.tombstones.delete(p);
    this.overlayDirs.add(p);
    this.metas.set(p, { mtimeMs: now, birthtimeMs: now, mode: 0o040755 });
    this.markDirty(p);
    return p;
  }

  readdirSync(rawPath: any, opts?: { withFileTypes?: boolean; recursive?: boolean } | string): any[] {
    const p = this.norm(rawPath);
    if (!this.hasDir(p)) {
      if (this.hasFile(p)) throw makeFsError('ENOTDIR', 'not a directory', p);
      throw makeFsError('ENOENT', 'no such file or directory', p);
    }
    const withFileTypes = typeof opts === 'object' && Boolean(opts?.withFileTypes);
    const recursive = typeof opts === 'object' && Boolean(opts?.recursive);
    const prefix = p === '/' ? '/' : `${p}/`;
    const entries = new Map<string, boolean>(); // relName -> isDir

    const visit = (fullPath: string, isDir: boolean) => {
      if (!fullPath.startsWith(prefix) || fullPath === p) return;
      if (this.tombstones.has(fullPath)) return;
      const rel = fullPath.slice(prefix.length);
      if (!recursive) {
        const slashIdx = rel.indexOf('/');
        if (slashIdx === -1) {
          entries.set(rel, isDir);
        } else {
          const top = rel.slice(0, slashIdx);
          if (!this.tombstones.has(`${prefix}${top}`)) entries.set(top, true);
        }
      } else {
        entries.set(rel, isDir);
      }
    };

    for (const d of this.baseDirs) visit(d, true);
    for (const d of this.overlayDirs) visit(d, true);
    for (const f of this.baseFiles.keys()) visit(f, false);
    for (const f of this.overlayFiles.keys()) visit(f, false);

    const sorted = Array.from(entries.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (withFileTypes) {
      return sorted.map(([name, isDir]) => new VfsDirent(name, isDir, p));
    }
    return sorted.map(([name]) => name);
  }

  unlinkSync(rawPath: any): void {
    const p = this.norm(rawPath);
    if (!this.hasFile(p)) throw makeFsError('ENOENT', 'no such file or directory', p);
    this.overlayFiles.delete(p);
    if (this.baseFiles.has(p)) this.tombstones.add(p);
    this.metas.delete(p);
    this.markDirty(p);
  }

  rmdirSync(rawPath: any, opts?: { recursive?: boolean }): void {
    const p = this.norm(rawPath);
    if (!this.hasDir(p)) throw makeFsError('ENOENT', 'no such file or directory', p);
    if (opts?.recursive) {
      this.rmSync(p, { recursive: true, force: true });
      return;
    }
    const children = this.readdirSync(p);
    if (children.length > 0) throw makeFsError('ENOTEMPTY', 'directory not empty', p);
    this.overlayDirs.delete(p);
    if (this.baseDirs.has(p)) this.tombstones.add(p);
    this.markDirty(p);
  }

  rmSync(rawPath: any, opts?: { recursive?: boolean; force?: boolean }): void {
    const p = this.norm(rawPath);
    if (!this.existsSync(p)) {
      if (opts?.force) return;
      throw makeFsError('ENOENT', 'no such file or directory', p);
    }
    if (this.hasFile(p)) {
      this.unlinkSync(p);
      return;
    }
    const prefix = p === '/' ? '/' : `${p}/`;
    const allPaths = new Set<string>([
      ...this.overlayFiles.keys(),
      ...this.baseFiles.keys(),
      ...this.overlayDirs,
      ...this.baseDirs,
    ]);
    for (const cand of allPaths) {
      if (cand === p || cand.startsWith(prefix)) {
        this.overlayFiles.delete(cand);
        this.overlayDirs.delete(cand);
        if (this.baseFiles.has(cand) || this.baseDirs.has(cand)) this.tombstones.add(cand);
        this.metas.delete(cand);
        this.markDirty(cand);
      }
    }
  }

  renameSync(oldRaw: any, newRaw: any): void {
    const oldP = this.norm(oldRaw);
    const newP = this.norm(newRaw);
    if (oldP === newP) return;
    if (newP.startsWith(`${oldP}/`)) {
      throw makeFsError(this.hasFile(oldP) ? 'ENOTDIR' : 'EINVAL', 'cannot rename path into itself', newP);
    }
    if (this.hasFile(oldP)) {
      const bytes = this.getFileBytes(oldP)!;
      const parent = path.dirname(newP);
      if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
      this.writeFileSync(newP, bytes);
      this.unlinkSync(oldP);
      return;
    }
    if (this.hasDir(oldP)) {
      this.mkdirSync(newP, { recursive: true });
      const items = this.readdirSync(oldP, { withFileTypes: true }) as VfsDirent[];
      for (const item of items) {
        this.renameSync(path.join(oldP, item.name), path.join(newP, item.name));
      }
      this.rmSync(oldP, { recursive: true, force: true });
      return;
    }
    throw makeFsError('ENOENT', 'no such file or directory', oldP);
  }

  copyFileSync(srcRaw: any, dstRaw: any): void {
    const bytes = this.readFileSync(srcRaw);
    const dstP = this.norm(dstRaw);
    const parent = path.dirname(dstP);
    if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
    this.writeFileSync(dstP, bytes);
  }

  cpSync(srcRaw: any, dstRaw: any, opts?: { recursive?: boolean }): void {
    const srcP = this.norm(srcRaw);
    const dstP = this.norm(dstRaw);
    if (this.hasFile(srcP)) {
      this.copyFileSync(srcP, dstP);
      return;
    }
    if (this.hasDir(srcP)) {
      if (!opts?.recursive) throw makeFsError('ERR_FS_EISDIR', 'is a directory', srcP);
      this.mkdirSync(dstP, { recursive: true });
      for (const name of this.readdirSync(srcP) as string[]) {
        this.cpSync(path.join(srcP, name), path.join(dstP, name), opts);
      }
      return;
    }
    throw makeFsError('ENOENT', 'no such file or directory', srcP);
  }

  accessSync(rawPath: any): void {
    if (!this.existsSync(rawPath)) throw makeFsError('ENOENT', 'no such file or directory', this.norm(rawPath));
  }

  chmodSync(): void {}
  chownSync(): void {}
  utimesSync(rawPath: any, _atime: any, mtime: any): void {
    const p = this.norm(rawPath);
    const meta = this.metas.get(p) || { mtimeMs: Date.now(), birthtimeMs: Date.now(), mode: 0o100644 };
    meta.mtimeMs = mtime instanceof Date ? mtime.getTime() : Number(mtime) * 1000;
    this.metas.set(p, meta);
  }

  realpathSync(rawPath: any): string {
    const p = this.norm(rawPath);
    if (!this.existsSync(p)) throw makeFsError('ENOENT', 'no such file or directory', p);
    return p;
  }

  readlinkSync(rawPath: any): string {
    const p = this.norm(rawPath);
    if (!this.existsSync(p)) throw makeFsError('ENOENT', 'no such file or directory', p);
    throw makeFsError('EINVAL', 'invalid argument', p);
  }

  symlinkSync(target: any, rawPath: any): void {
    const p = this.norm(rawPath);
    const parent = path.dirname(p);
    if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
    this.writeFileSync(p, String(target));
  }

  mkdtempSync(prefix: string): string {
    const dir = `${prefix}${Math.random().toString(36).slice(2, 10)}`;
    this.mkdirSync(dir, { recursive: true });
    return this.norm(dir);
  }

  openSync(rawPath: any, flags = 'r'): number {
    const p = this.norm(rawPath);
    const f = String(flags);
    if ((f.includes('w') || f.includes('a')) && !this.hasFile(p)) {
      const parent = path.dirname(p);
      if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
      this.writeFileSync(p, Buffer.alloc(0));
    } else if (f.includes('r') && !this.hasFile(p)) {
      throw makeFsError('ENOENT', 'no such file or directory', p);
    }
    const fd = this.nextFd++;
    this.fds.set(fd, { path: p, pos: 0, flags: f });
    return fd;
  }

  readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number | null): number {
    const handle = this.fds.get(fd);
    if (!handle) throw makeFsError('EBADF', 'bad file descriptor');
    const data = this.getFileBytes(handle.path) || new Uint8Array(0);
    const pos = position !== null && position !== undefined ? position : handle.pos;
    if (pos >= data.length) return 0;
    const toCopy = Math.min(length, data.length - pos);
    buffer.set(data.subarray(pos, pos + toCopy), offset);
    handle.pos = pos + toCopy;
    return toCopy;
  }

  writeSync(fd: number, data: Uint8Array | string, offsetOrPos?: number, length?: number): number {
    const handle = this.fds.get(fd);
    if (!handle) throw makeFsError('EBADF', 'bad file descriptor');
    const chunk = typeof data === 'string'
      ? Buffer.from(data, 'utf8')
      : data.subarray(offsetOrPos || 0, (offsetOrPos || 0) + (length ?? data.length));
    this.appendFileSync(handle.path, chunk);
    return chunk.length;
  }

  fstatSync(fd: number): VfsStats {
    const handle = this.fds.get(fd);
    if (!handle) throw makeFsError('EBADF', 'bad file descriptor');
    return this.statSync(handle.path)!;
  }

  closeSync(fd: number): void {
    this.fds.delete(fd);
  }

  createReadStream(rawPath: any, opts?: { start?: number; end?: number }): Readable {
    const r = new Readable();
    queueMicrotask(() => {
      try {
        let buf = this.readFileSync(rawPath) as Buffer;
        if (opts?.start !== undefined || opts?.end !== undefined) {
          buf = buf.subarray(opts.start ?? 0, opts.end !== undefined ? opts.end + 1 : undefined);
        }
        r.emit('open', 0);
        if (buf.length > 0) r.push(buf);
        r.push(null);
      } catch (err) {
        r.destroy(err as Error);
      }
    });
    return r;
  }

  createWriteStream(rawPath: any): Writable {
    const chunks: Uint8Array[] = [];
    const p = this.norm(rawPath);
    return new Writable({
      write(chunk: any, enc: string, cb: (err?: Error | null) => void) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, (enc as BufferEncoding) || 'utf8') : Buffer.from(chunk));
        cb();
      },
      final: (cb: (err?: Error | null) => void) => {
        try {
          const parent = path.dirname(p);
          if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
          this.writeFileSync(p, Buffer.concat(chunks));
          cb();
        } catch (err) {
          cb(err as Error);
        }
      },
    });
  }

  watch(): EventEmitter & { close: () => void } {
    return Object.assign(new EventEmitter(), { close() {} });
  }

  exportWritableFiles(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [p, bytes] of this.overlayFiles.entries()) {
      if (this.tombstones.has(p) || p.startsWith('/tmp')) continue;
      out[p] = Buffer.from(bytes).toString('base64');
    }
    return out;
  }

  async importWritableFiles(files: Record<string, string>): Promise<number> {
    let count = 0;
    for (const [p, b64] of Object.entries(files)) {
      const normP = this.norm(p);
      const parent = path.dirname(normP);
      if (!this.hasDir(parent)) this.mkdirSync(parent, { recursive: true });
      this.writeFileSync(normP, Buffer.from(b64, 'base64'));
      count++;
    }
    await this.flush();
    return count;
  }

  resetWritable(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushRetryTimer) {
      clearTimeout(this.flushRetryTimer);
      this.flushRetryTimer = null;
    }
    this.flushRetryCount = 0;
    this.lastFlushError = null;
    this.overlayFiles.clear();
    this.overlayDirs.clear();
    this.tombstones.clear();
    this.dirtyVersions.clear();
  }
}

export const vfs = new PureLukerVfs();

function wrapCb<T extends (...args: any[]) => any>(syncFn: T) {
  return (...args: any[]) => {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    try {
      const res = syncFn(...args);
      queueMicrotask(() => cb?.(null, res));
    } catch (err) {
      queueMicrotask(() => cb?.(err));
    }
  };
}

export const constants = {
  F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
  COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4,
};

export class ReadStream extends Readable {
  path: string;
  constructor(rawPath: any, opts?: { start?: number; end?: number }) {
    super();
    this.path = vfs.norm(rawPath);
    queueMicrotask(() => {
      try {
        let buf = vfs.readFileSync(this.path) as Buffer;
        if (opts?.start !== undefined || opts?.end !== undefined) {
          buf = buf.subarray(opts.start ?? 0, opts.end !== undefined ? opts.end + 1 : undefined);
        }
        this.emit('open', 0);
        if (buf.length > 0) this.push(buf);
        this.push(null);
      } catch (err) {
        this.destroy(err as Error);
      }
    });
  }
  close(cb?: () => void): void {
    this.destroy();
    if (cb) queueMicrotask(cb);
  }
}

export class WriteStream extends Writable {
  path: string;
  constructor(rawPath: any) {
    const chunks: Uint8Array[] = [];
    const p = vfs.norm(rawPath);
    super({
      write(chunk: any, enc: string, cb: (err?: Error | null) => void) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, (enc as BufferEncoding) || 'utf8') : Buffer.from(chunk));
        cb();
      },
      final: (cb: (err?: Error | null) => void) => {
        try {
          const parent = path.dirname(p);
          if (!vfs.existsSync(parent)) vfs.mkdirSync(parent, { recursive: true });
          vfs.writeFileSync(p, Buffer.concat(chunks));
          cb();
        } catch (err) {
          cb(err as Error);
        }
      },
    });
    this.path = p;
  }
  close(cb?: () => void): void {
    this.destroy();
    if (cb) queueMicrotask(cb);
  }
}

export const existsSync = vfs.existsSync.bind(vfs);
export const statSync = vfs.statSync.bind(vfs);
export const lstatSync = vfs.lstatSync.bind(vfs);
export const readFileSync = vfs.readFileSync.bind(vfs);
export const writeFileSync = vfs.writeFileSync.bind(vfs);
export const appendFileSync = vfs.appendFileSync.bind(vfs);
export const mkdirSync = vfs.mkdirSync.bind(vfs);
export const readdirSync = vfs.readdirSync.bind(vfs);
export const unlinkSync = vfs.unlinkSync.bind(vfs);
export const rmdirSync = vfs.rmdirSync.bind(vfs);
export const rmSync = vfs.rmSync.bind(vfs);
export const renameSync = vfs.renameSync.bind(vfs);
export const copyFileSync = vfs.copyFileSync.bind(vfs);
export const cpSync = vfs.cpSync.bind(vfs);
export const accessSync = vfs.accessSync.bind(vfs);
export const chmodSync = vfs.chmodSync.bind(vfs);
export const chownSync = vfs.chownSync.bind(vfs);
export const utimesSync = vfs.utimesSync.bind(vfs);
export const realpathSync = vfs.realpathSync.bind(vfs);
export const readlinkSync = vfs.readlinkSync.bind(vfs);
export const symlinkSync = vfs.symlinkSync.bind(vfs);
export const mkdtempSync = vfs.mkdtempSync.bind(vfs);
export const openSync = vfs.openSync.bind(vfs);
export const readSync = vfs.readSync.bind(vfs);
export const writeSync = vfs.writeSync.bind(vfs);
export const fstatSync = vfs.fstatSync.bind(vfs);
export const closeSync = vfs.closeSync.bind(vfs);
export const createReadStream = (p: any, opts?: { start?: number; end?: number }) => new ReadStream(p, opts);
export const createWriteStream = (p: any) => new WriteStream(p);
export const watch = vfs.watch.bind(vfs);
export const watchFile = () => {};
export const unwatchFile = () => {};

export const exists = (p: any, cb: (ok: boolean) => void) => queueMicrotask(() => cb(vfs.existsSync(p)));
export const stat = wrapCb(statSync);
export const lstat = wrapCb(lstatSync);
export const readFile = wrapCb(readFileSync);
export const writeFile = wrapCb(writeFileSync);
export const appendFile = wrapCb(appendFileSync);
export const mkdir = wrapCb(mkdirSync);
export const readdir = wrapCb(readdirSync);
export const unlink = wrapCb(unlinkSync);
export const rmdir = wrapCb(rmdirSync);
export const rm = wrapCb(rmSync);
export const rename = wrapCb(renameSync);
export const copyFile = wrapCb(copyFileSync);
export const cp = wrapCb(cpSync);
export const access = wrapCb(accessSync);
export const chmod = wrapCb(chmodSync);
export const realpath = wrapCb(realpathSync);
export const readlink = wrapCb(readlinkSync);
export const symlink = (target: any, p: any, typeOrCb?: any, maybeCb?: any) => {
  const cb = typeof typeOrCb === 'function' ? typeOrCb : maybeCb;
  try {
    vfs.symlinkSync(target, p);
    queueMicrotask(() => cb?.(null));
  } catch (err) {
    queueMicrotask(() => cb?.(err));
  }
};
export const mkdtemp = wrapCb(mkdtempSync);
export const open = wrapCb(openSync);
export const read = (fd: number, buf: Uint8Array, off: number, len: number, pos: number | null, cb: any) => {
  try { const n = vfs.readSync(fd, buf, off, len, pos); queueMicrotask(() => cb?.(null, n, buf)); }
  catch (err) { queueMicrotask(() => cb?.(err)); }
};
export const write = wrapCb(writeSync);
export const fstat = wrapCb(fstatSync);
export const close = wrapCb(closeSync);

export const promises = {
  constants,
  stat: async (p: any, opts?: any) => vfs.statSync(p, opts),
  lstat: async (p: any, opts?: any) => vfs.lstatSync(p, opts),
  readFile: async (p: any, opts?: any) => vfs.readFileSync(p, opts),
  writeFile: async (p: any, data: any, opts?: any) => vfs.writeFileSync(p, data, opts),
  appendFile: async (p: any, data: any, opts?: any) => vfs.appendFileSync(p, data, opts),
  mkdir: async (p: any, opts?: any) => vfs.mkdirSync(p, opts),
  readdir: async (p: any, opts?: any) => vfs.readdirSync(p, opts),
  unlink: async (p: any) => vfs.unlinkSync(p),
  rmdir: async (p: any, opts?: any) => vfs.rmdirSync(p, opts),
  rm: async (p: any, opts?: any) => vfs.rmSync(p, opts),
  rename: async (a: any, b: any) => vfs.renameSync(a, b),
  copyFile: async (a: any, b: any) => vfs.copyFileSync(a, b),
  cp: async (a: any, b: any, opts?: any) => vfs.cpSync(a, b, opts),
  access: async (p: any) => vfs.accessSync(p),
  chmod: async () => {},
  utimes: async (p: any, a: any, m: any) => vfs.utimesSync(p, a, m),
  realpath: async (p: any) => vfs.realpathSync(p),
  readlink: async (p: any) => vfs.readlinkSync(p),
  symlink: async (target: any, p: any) => vfs.symlinkSync(target, p),
  mkdtemp: async (prefix: string) => vfs.mkdtempSync(prefix),
  open: async (p: any, flags = 'r') => {
    const fd = vfs.openSync(p, flags);
    return {
      fd,
      read: async (buf: Uint8Array, off = 0, len = buf.length, pos: number | null = null) => ({
        bytesRead: vfs.readSync(fd, buf, off, len, pos),
        buffer: buf,
      }),
      write: async (data: Uint8Array | string) => ({ bytesWritten: vfs.writeSync(fd, data), buffer: data }),
      stat: async () => vfs.fstatSync(fd),
      close: async () => vfs.closeSync(fd),
    };
  },
};

export function writeFileAtomicSync(p: string, data: any, opts?: any): void {
  const parent = path.dirname(path.resolve(p));
  if (!vfs.existsSync(parent)) vfs.mkdirSync(parent, { recursive: true });
  vfs.writeFileSync(p, data, opts);
}

export async function writeFileAtomic(p: string, data: any, opts?: any): Promise<void> {
  writeFileAtomicSync(p, data, opts);
}
(writeFileAtomic as any).sync = writeFileAtomicSync;

export const Stats = VfsStats;

const fsDefault = {
  constants, promises, ReadStream, WriteStream, existsSync, statSync, lstatSync, readFileSync, writeFileSync, appendFileSync,
  mkdirSync, readdirSync, unlinkSync, rmdirSync, rmSync, renameSync, copyFileSync, cpSync,
  accessSync, chmodSync, chownSync, utimesSync, realpathSync, readlinkSync, symlinkSync, mkdtempSync,
  openSync, readSync, writeSync, fstatSync, closeSync, createReadStream, createWriteStream,
  watch, watchFile, unwatchFile, exists, stat, lstat, readFile, writeFile, appendFile,
  mkdir, readdir, unlink, rmdir, rm, rename, copyFile, cp, access, chmod, realpath, readlink, symlink, mkdtemp,
  open, read, write, fstat, close, Stats,
};
export default fsDefault;
