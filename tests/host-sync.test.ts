import { describe, it, expect } from 'vitest';
import { createHostSyncApi, SNAPSHOT_SCHEMA, SNAPSHOT_VERSION } from '../src/shim/host-sync.js';

function createMemVfsHandle(initial: Record<string, string> = {}) {
  const map = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(initial)) {
    map.set(k, new TextEncoder().encode(v));
  }
  return {
    exportWritableFiles() {
      const out: Record<string, Uint8Array> = {};
      for (const [k, v] of map.entries()) out[k] = v;
      return out;
    },
    async importWritableFiles(files: Record<string, Uint8Array>) {
      for (const [k, v] of Object.entries(files)) map.set(k, v);
    },
    map,
  };
}

describe('VFS host-sync snapshot & remote sync', () => {
  it('exports and imports VFS v2 snapshots losslessly', async () => {
    const srcVfs = createMemVfsHandle({
      '/app/data/default-user/settings.json': '{"theme":"Dark"}',
    });
    const dstVfs = createMemVfsHandle();
    const dummyFetch = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;

    const srcSync = createHostSyncApi({
      getVfs: async () => srcVfs,
      localFetch: dummyFetch,
      nativeFetch: dummyFetch,
      targetId: 'luker',
      dbName: 'pureluker_vfs_v2',
    });
    const dstSync = createHostSyncApi({
      getVfs: async () => dstVfs,
      localFetch: dummyFetch,
      nativeFetch: dummyFetch,
      targetId: 'luker',
      dbName: 'pureluker_vfs_v2',
    });

    const snap = await srcSync.exportSnapshot();
    expect(snap.schema).toBe(SNAPSHOT_SCHEMA);
    expect(snap.version).toBe(SNAPSHOT_VERSION);
    expect(Object.keys(snap.files)).toContain('/app/data/default-user/settings.json');

    const res = await dstSync.importSnapshot(snap);
    expect(res.imported).toBe(1);
    const restored = new TextDecoder().decode(dstVfs.map.get('/app/data/default-user/settings.json'));
    expect(restored).toBe('{"theme":"Dark"}');
  });
});
