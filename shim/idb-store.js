/**
 * PureLuker IndexedDB + In-Memory Storage Adapter.
 * Uses IndexedDB in browsers and falls back to an in-memory Map in Node/tests.
 */
const DB_NAME = 'pureluker_v1';
const DB_VERSION = 1;
const STORE_NAMES = [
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
];

export class MemoryStore {
  constructor() {
    this.tables = new Map(STORE_NAMES.map((name) => [name, new Map()]));
  }

  _table(store) {
    if (!this.tables.has(store)) this.tables.set(store, new Map());
    return this.tables.get(store);
  }

  async get(store, key) {
    const val = this._table(store).get(key);
    return val === undefined ? undefined : structuredClone(val);
  }

  async set(store, key, value) {
    this._table(store).set(key, structuredClone(value));
    return value;
  }

  async delete(store, key) {
    return this._table(store).delete(key);
  }

  async list(store) {
    return Array.from(this._table(store).entries()).map(([key, value]) => ({
      key,
      value: structuredClone(value),
    }));
  }

  async keys(store) {
    return Array.from(this._table(store).keys());
  }

  async clear(store) {
    this._table(store).clear();
  }
}

export class IndexedDBStore {
  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
    this._dbPromise = null;
  }

  _open() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of STORE_NAMES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name);
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbPromise;
  }

  async _tx(store, mode, fn) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const os = tx.objectStore(store);
      const req = fn(os);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async get(store, key) {
    return this._tx(store, 'readonly', (os) => os.get(key));
  }

  async set(store, key, value) {
    await this._tx(store, 'readwrite', (os) => os.put(value, key));
    return value;
  }

  async delete(store, key) {
    await this._tx(store, 'readwrite', (os) => os.delete(key));
    return true;
  }

  async keys(store) {
    return this._tx(store, 'readonly', (os) => os.getAllKeys());
  }

  async list(store) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly');
      const os = tx.objectStore(store);
      const out = [];
      const cursorReq = os.openCursor();
      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) return resolve(out);
        out.push({ key: cursor.key, value: cursor.value });
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
  }

  async clear(store) {
    await this._tx(store, 'readwrite', (os) => os.clear());
  }
}

export function createStore() {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDBStore();
  }
  return new MemoryStore();
}
