import { openDB, type IDBPDatabase } from 'idb';

export const STORE_NAMES = [
  'kv',
  'characters',
  'chats',
  'worldinfo',
  'presets',
  'groups',
  'themes',
  'quick_replies',
  'backgrounds',
  'avatars',
  'secrets',
  'skills',
  'files',
  'backups',
  'state',
  'chat_state',
  'char_state',
  'preset_state',
  'vectors',
  'vfs',
  'turns',
] as const;

export type StoreName = (typeof STORE_NAMES)[number];

export interface StorageEntry<T = unknown> {
  key: string;
  value: T;
}

export interface StorageAdapter {
  get<T = unknown>(store: StoreName, key: string): Promise<T | undefined>;
  set<T = unknown>(store: StoreName, key: string, value: T): Promise<T>;
  delete(store: StoreName, key: string): Promise<boolean>;
  list<T = unknown>(store: StoreName): Promise<StorageEntry<T>[]>;
  keys(store: StoreName): Promise<string[]>;
  clear(store: StoreName): Promise<void>;
}

export class MemoryStore implements StorageAdapter {
  private readonly tables = new Map<StoreName, Map<string, unknown>>(
    STORE_NAMES.map((name) => [name, new Map<string, unknown>()]),
  );

  private table(store: StoreName): Map<string, unknown> {
    let t = this.tables.get(store);
    if (!t) {
      t = new Map();
      this.tables.set(store, t);
    }
    return t;
  }

  async get<T = unknown>(store: StoreName, key: string): Promise<T | undefined> {
    const val = this.table(store).get(key);
    return val === undefined ? undefined : (structuredClone(val) as T);
  }

  async set<T = unknown>(store: StoreName, key: string, value: T): Promise<T> {
    this.table(store).set(key, structuredClone(value));
    return value;
  }

  async delete(store: StoreName, key: string): Promise<boolean> {
    return this.table(store).delete(key);
  }

  async list<T = unknown>(store: StoreName): Promise<StorageEntry<T>[]> {
    return Array.from(this.table(store).entries()).map(([key, value]) => ({
      key,
      value: structuredClone(value) as T,
    }));
  }

  async keys(store: StoreName): Promise<string[]> {
    return Array.from(this.table(store).keys());
  }

  async clear(store: StoreName): Promise<void> {
    this.table(store).clear();
  }
}

export class IndexedDBStore implements StorageAdapter {
  private dbPromise: Promise<IDBPDatabase> | null = null;

  constructor(private readonly dbName = 'pureluker_v1') {}

  private open(): Promise<IDBPDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDB(this.dbName, 2, {
        upgrade(db) {
          for (const name of STORE_NAMES) {
            if (!db.objectStoreNames.contains(name)) {
              db.createObjectStore(name);
            }
          }
        },
      });
    }
    return this.dbPromise;
  }

  async get<T = unknown>(store: StoreName, key: string): Promise<T | undefined> {
    const db = await this.open();
    return (await db.get(store, key)) as T | undefined;
  }

  async set<T = unknown>(store: StoreName, key: string, value: T): Promise<T> {
    const db = await this.open();
    await db.put(store, value, key);
    return value;
  }

  async delete(store: StoreName, key: string): Promise<boolean> {
    const db = await this.open();
    await db.delete(store, key);
    return true;
  }

  async keys(store: StoreName): Promise<string[]> {
    const db = await this.open();
    const raw = await db.getAllKeys(store);
    return raw.map((k) => String(k));
  }

  async list<T = unknown>(store: StoreName): Promise<StorageEntry<T>[]> {
    const db = await this.open();
    const tx = db.transaction(store, 'readonly');
    const out: StorageEntry<T>[] = [];
    let cursor = await tx.store.openCursor();
    while (cursor) {
      out.push({ key: String(cursor.key), value: cursor.value as T });
      cursor = await cursor.continue();
    }
    await tx.done;
    return out;
  }

  async clear(store: StoreName): Promise<void> {
    const db = await this.open();
    await db.clear(store);
  }
}

export function createStore(dbName?: string): StorageAdapter {
  if (typeof indexedDB !== 'undefined') {
    const resolved =
      dbName ||
      String((globalThis as Record<string, unknown>).__PURELUKER_DB_NAME__ || '').trim() ||
      'pureluker_v1';
    return new IndexedDBStore(resolved);
  }
  return new MemoryStore();
}

export function resolveProfileDbName(baseDbName = 'pureluker_v1', profileId?: string | null): string {
  const clean = String(profileId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!clean || clean === 'default' || clean === 'default-user') {
    return baseDbName;
  }
  return `${baseDbName}_${clean}`;
}
