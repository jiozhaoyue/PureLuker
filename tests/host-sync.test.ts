import { describe, it, expect } from 'vitest';
import { MemoryStore } from '../src/shim/store.js';
import { SNAPSHOT_SCHEMA, createHostSyncApi } from '../src/shim/host-sync.js';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('host-sync thin glue', () => {
  it('exports and imports a full snapshot losslessly', async () => {
    const srcStore = new MemoryStore();
    await srcStore.set('kv', 'settings', { theme: 'dark' });
    await srcStore.set('characters', 'alice.png', { name: 'Alice', avatar: 'alice.png' });
    await srcStore.set('worldinfo', 'lore', { entries: { '0': { content: 'hi' } } });

    const srcApi = createHostSyncApi({
      store: srcStore,
      nativeFetch: fetch,
      targetId: 'luker',
      dbName: 'pureluker_v1',
    });
    const snap = await srcApi.exportSnapshot();
    expect(snap.schema).toBe(SNAPSHOT_SCHEMA);
    expect(snap.targetId).toBe('luker');

    const dstStore = new MemoryStore();
    const dstApi = createHostSyncApi({
      store: dstStore,
      nativeFetch: fetch,
      targetId: 'luker',
      dbName: 'pureluker_v1',
    });
    const res = await dstApi.importSnapshot(snap);
    expect(res.imported).toBe(3);
    expect(await dstStore.get('kv', 'settings')).toEqual({ theme: 'dark' });
    expect(await dstStore.get('characters', 'alice.png')).toEqual({ name: 'Alice', avatar: 'alice.png' });
  });

  it('pulls settings, presets, characters, and worldinfo from a Luker host with CSRF', async () => {
    const store = new MemoryStore();
    const seenHeaders: Array<string | null> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/api/sync/health')) return jsonRes({ ok: true });
      if (url.endsWith('/csrf-token')) return jsonRes({ token: 'tok-123' });
      seenHeaders.push(headers.get('X-CSRF-Token'));
      if (url.endsWith('/api/settings/get')) {
        return jsonRes({
          settings: JSON.stringify({ main_api: 'openai' }),
          world_names: ['w1'],
          openai_setting_names: ['Default'],
          openai_settings: [JSON.stringify({ temperature: 0.7 })],
        });
      }
      if (url.endsWith('/api/characters/all')) {
        return jsonRes([{ name: 'Bob', avatar: 'bob.png' }]);
      }
      if (url.endsWith('/api/worldinfo/get')) {
        return jsonRes({ entries: { '0': { comment: 'rule' } } });
      }
      return jsonRes({}, 404);
    };

    const api = createHostSyncApi({
      store,
      nativeFetch: mockFetch,
      targetId: 'luker',
      dbName: 'pureluker_v1',
    });
    const res = await api.pullFromHost();
    expect(res.ok).toBe(true);
    expect(res.hostKind).toBe('luker');
    expect(res.counts).toEqual({ settings: 1, characters: 1, worldinfo: 1, presets: 1 });
    expect(seenHeaders.every((h) => h === 'tok-123')).toBe(true);
    expect(await store.get('presets', 'Default')).toEqual({ temperature: 0.7 });
  });

  it('pushes settings, worldinfo, and characters back to a SillyTavern host', async () => {
    const store = new MemoryStore();
    await store.set('kv', 'settings', { main_api: 'openai' });
    await store.set('worldinfo', 'w1', { entries: {} });
    await store.set('characters', 'alice.png', { name: 'Alice' });
    const calls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/api/sync/health')) return jsonRes({}, 404);
      if (url.endsWith('/version')) return jsonRes({ pkgVersion: '1.12.0' });
      if (url.endsWith('/csrf-token')) return jsonRes({ token: 'st-tok' });
      return jsonRes({ result: 'ok' });
    };

    const api = createHostSyncApi({
      store,
      nativeFetch: mockFetch,
      targetId: 'sillytavern',
      dbName: 'puretavern_v1',
    });
    const res = await api.pushToHost();
    expect(res.ok).toBe(true);
    expect(res.hostKind).toBe('sillytavern');
    expect(res.counts).toEqual({ settings: 1, characters: 1, worldinfo: 1, presets: 0 });
    expect(calls).toContain('/api/settings/save');
    expect(calls).toContain('/api/worldinfo/edit');
    expect(calls).toContain('/api/characters/edit');
  });
});
