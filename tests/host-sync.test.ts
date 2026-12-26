import { describe, it, expect } from 'vitest';
import { createHostSyncApi, SNAPSHOT_SCHEMA } from '../src/shim/host-sync.js';

function createMemVfsHandle(initial: Record<string, string> = {}) {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(initial)) {
    map.set(k, Buffer.from(v, 'utf8').toString('base64'));
  }
  return {
    exportWritableFiles() {
      const out: Record<string, string> = {};
      for (const [k, v] of map.entries()) out[k] = v;
      return out;
    },
    async importWritableFiles(files: Record<string, string>) {
      let n = 0;
      for (const [k, v] of Object.entries(files)) {
        map.set(k, v);
        n += 1;
      }
      return n;
    },
    map,
  };
}

describe('VFS host-sync snapshot & remote sync', () => {
  it('exports and imports VFS snapshots losslessly', async () => {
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
      dbName: 'pureluker',
    });
    const dstSync = createHostSyncApi({
      getVfs: async () => dstVfs,
      localFetch: dummyFetch,
      nativeFetch: dummyFetch,
      targetId: 'luker',
      dbName: 'pureluker',
    });

    const snap = await srcSync.exportSnapshot();
    expect(snap.schema).toBe(SNAPSHOT_SCHEMA);
    expect(Object.keys(snap.files)).toContain('/app/data/default-user/settings.json');

    const res = await dstSync.importSnapshot(snap);
    expect(res.imported).toBe(1);
    const restored = Buffer.from(dstVfs.map.get('/app/data/default-user/settings.json')!, 'base64').toString('utf8');
    expect(restored).toBe('{"theme":"Dark"}');

    await expect(dstSync.importSnapshot({ schema: 'wrong' as any, targetId: 'luker', dbName: 'x', exportedAt: '', files: {} })).rejects.toThrow(/Invalid snapshot/);
  });
});
