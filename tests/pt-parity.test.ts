import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createStore, resolveProfileDbName } from '../src/shim/store.js';
import {
  exportDefaultUserZip,
  importDefaultUserZip,
  previewDefaultUserZip,
} from '../src/shim/backup-archive.js';
import { extractCharacterFromPng, isPngBytes } from '../src/shim/png-card.js';
import { parseGitHubRepoUrl, validateExtensionManifest } from '../src/shim/extension-installer.js';
import { createVirtualApp } from '../src/shim/router.js';

describe('PureLuker Host-Native data/default-user/ ZIP & Multi-Profile Parity', () => {
  it('resolves isolated IndexedDB names per profile', () => {
    expect(resolveProfileDbName('pureluker_v1', 'default')).toBe('pureluker_v1');
    expect(resolveProfileDbName('pureluker_v1', 'Work Profile #2')).toBe('pureluker_v1_work_profile_2');
  });

  it('exports standard data/default-user/ ZIP with embedded PNG character card & round-trips with recovery point', async () => {
    const srcStore = createStore();
    await srcStore.set('kv', 'settings', { theme: 'Dark', power_user: { fast_ui_mode: true } });
    await srcStore.set('characters', 'Seraphina.png', { name: 'Seraphina', description: 'Tavern keeper' });
    await srcStore.set('chats', 'Seraphina::chat_01.jsonl', [
      { user_name: 'You', character_name: 'Seraphina' },
      { name: 'Seraphina', mes: 'Welcome back.' },
    ]);
    await srcStore.set('worldinfo', 'Aldoria', { entries: { '0': { comment: 'Capital' } } });

    const zipBytes = await exportDefaultUserZip(srcStore);
    const files = unzipSync(zipBytes);

    expect(files['data/default-user/settings.json']).toBeDefined();
    expect(files['data/default-user/characters/Seraphina.png']).toBeDefined();
    expect(files['data/default-user/chats/Seraphina/chat_01.jsonl']).toBeDefined();
    expect(files['data/default-user/worlds/Aldoria.json']).toBeDefined();

    // Verify character file is a genuine PNG with embedded ST/Luker chara metadata
    const pngBytes = files['data/default-user/characters/Seraphina.png'];
    expect(isPngBytes(pngBytes)).toBe(true);
    const extracted = extractCharacterFromPng(pngBytes);
    expect(extracted?.name).toBe('Seraphina');

    // Import into a target store with an existing conflict
    const dstStore = createStore();
    await dstStore.set('kv', 'settings', { theme: 'Old' });

    const preview = await previewDefaultUserZip(dstStore, zipBytes);
    expect(preview.conflicts).toBe(1);
    expect(preview.added).toBe(3);

    const skipRes = await importDefaultUserZip(dstStore, zipBytes, 'skip');
    expect(skipRes.recoveryId).toMatch(/^recovery_/);
    expect(skipRes.skipped).toBe(1);
    expect(skipRes.imported).toBe(3);
    expect((await dstStore.get<{ theme: string }>('kv', 'settings'))?.theme).toBe('Old');
    expect((await dstStore.get<{ name: string }>('characters', 'Seraphina.png'))?.name).toBe('Seraphina');

    const mergeRes = await importDefaultUserZip(dstStore, zipBytes, 'merge');
    expect(mergeRes.imported).toBe(4);
    expect((await dstStore.get<{ theme: string }>('kv', 'settings'))?.theme).toBe('Dark');

    // Pre-import recovery snapshot stored in backups
    const backups = await dstStore.list('backups');
    expect(backups.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects path traversal entries in untrusted ZIPs', async () => {
    const store = createStore();
    const evilZip = zipSync({ '../evil.json': strToU8('{}') });
    await expect(previewDefaultUserZip(store, evilZip)).rejects.toThrow(/Unsafe archive path/);
  });

  it('exposes /api/users/backup and /api/users/restore on virtual router', async () => {
    const store = createStore();
    await store.set('kv', 'settings', { lang: 'zh-CN' });
    const app = createVirtualApp({ store });

    const expRes = await app.request('/api/users/backup', { method: 'POST' });
    expect(expRes.status).toBe(200);
    expect(expRes.headers.get('content-type')).toContain('application/zip');
    const zipBytes = new Uint8Array(await expRes.arrayBuffer());

    const store2 = createStore();
    const app2 = createVirtualApp({ store: store2 });
    const impRes = await app2.request('/api/users/restore?strategy=merge', {
      method: 'POST',
      body: zipBytes,
    });
    expect(impRes.status).toBe(200);
    const body = (await impRes.json()) as { ok: boolean; imported: number };
    expect(body.ok).toBe(true);
    expect(body.imported).toBe(1);
    expect((await store2.get<{ lang: string }>('kv', 'settings'))?.lang).toBe('zh-CN');
  });

  it('parses GitHub extension URLs and validates manifests', () => {
    expect(parseGitHubRepoUrl('https://github.com/SillyTavern/Extension-Test/tree/dev')).toEqual({
      owner: 'SillyTavern',
      repo: 'Extension-Test',
      ref: 'dev',
    });
    expect(validateExtensionManifest({ display_name: 'My Ext', js: 'index.js' }).js).toBe('index.js');
    expect(() => validateExtensionManifest({ display_name: 'Bad', js: '../escape.js' })).toThrow();
  });

  it('supports Luker native backup/ticket + chunked restore-backup flow', async () => {
    const srcStore = createStore();
    await srcStore.set('kv', 'settings', { theme: 'LukerDark' });
    const app1 = createVirtualApp({ store: srcStore });

    const ticketRes = await app1.request('/api/users/backup/ticket', { method: 'POST' });
    expect(ticketRes.status).toBe(200);
    const { downloadUrl, statusUrl } = (await ticketRes.json()) as { downloadUrl: string; statusUrl: string };
    expect((await (await app1.request(statusUrl)).json() as { done: boolean }).done).toBe(true);
    const zipBytes = new Uint8Array(await (await app1.request(downloadUrl)).arrayBuffer());

    const dstStore = createStore();
    const app2 = createVirtualApp({ store: dstStore });
    const { uploadId } = (await (await app2.request('/api/users/restore-backup/uploads', { method: 'POST' })).json()) as { uploadId: string };
    const putRes = await app2.request(`/api/users/restore-backup/uploads/${uploadId}/chunks/0`, { method: 'PUT', body: zipBytes });
    expect(putRes.status).toBe(200);
    const finRes = await app2.request(`/api/users/restore-backup/uploads/${uploadId}/finalize`, { method: 'POST' });
    expect(finRes.status).toBe(200);
    const probeRes = await app2.request('/api/users/restore-backup/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    });
    expect(((await probeRes.json()) as { engineKind: string }).engineKind).toBe('fs');

    const restoreRes = await app2.request('/api/users/restore-backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId, mode: 'merge' }),
    });
    expect(restoreRes.status).toBe(200);
    expect((await dstStore.get<{ theme: string }>('kv', 'settings'))?.theme).toBe('LukerDark');
  });

  it('supports Luker built-in Card-App VFS CRUD and history rollback', async () => {
    const store = createStore();
    const app = createVirtualApp({ store });

    const put1 = await app.request('/api/card-app/char_1/index.html', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '<h1>v1</h1>' }),
    });
    expect(put1.status).toBe(200);

    const listRes = await app.request('/api/card-app/char_1/files');
    expect(((await listRes.json()) as { files: Array<{ path: string }> }).files[0].path).toBe('index.html');

    const hist = (await (await app.request('/api/card-app/char_1/history')).json()) as { history: Array<{ hash: string }> };
    expect(hist.history.length).toBe(1);

    await app.request('/api/card-app/char_1/index.html', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '<h1>v2</h1>' }),
    });

    const rb = await app.request('/api/card-app/char_1/rollback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash: hist.history[0].hash }),
    });
    expect(rb.status).toBe(200);

    const readBack = (await (await app.request('/api/card-app/char_1/index.html')).json()) as { content: string };
    expect(readBack.content).toBe('<h1>v1</h1>');
  });

  it('runs exact js-tiktoken encoding/decoding/counting on /api/tokenizers/*', async () => {
    const app = createVirtualApp({ store: createStore() });
    const encRes = await app.request('/api/tokenizers/openai/encode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello PureLuker!' }),
    });
    expect(encRes.status).toBe(200);
    const enc = (await encRes.json()) as { ids: number[]; count: number; approximate: boolean };
    expect(enc.approximate).toBe(false);
    expect(enc.count).toBeGreaterThan(0);

    const decRes = await app.request('/api/tokenizers/openai/decode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: enc.ids }),
    });
    const dec = (await decRes.json()) as { text: string; approximate: boolean };
    expect(dec.approximate).toBe(false);
    expect(dec.text).toBe('Hello PureLuker!');
  });

  it('supports Luker native LAN migration offer/address/import via smartFetch bridge', async () => {
    const srcStore = createStore();
    await srcStore.set('kv', 'settings', { theme: 'LANTheme' });
    const app1 = createVirtualApp({ store: srcStore });

    const addr = await (await app1.request('/api/users/lan-migration/address', { method: 'POST' })).json() as { ok: boolean };
    expect(addr.ok).toBe(true);

    const offer = (await (await app1.request('/api/users/lan-migration/offer', { method: 'POST' })).json()) as { ok: boolean; downloadUrl: string };
    expect(offer.ok).toBe(true);
    const zipBytes = new Uint8Array(await (await app1.request(offer.downloadUrl)).arrayBuffer());

    // Simulate privileged CORS bridge returning standard Web Response
    (globalThis as any).__HOST_BRIDGE__ = {
      version: 1,
      transport: 'gm-xmlhttprequest',
      fetch: async () => new Response(zipBytes, {
        status: 200,
        headers: { 'content-type': 'application/zip' },
      }),
    };

    try {
      const dstStore = createStore();
      const app2 = createVirtualApp({ store: dstStore });
      const impRes = await app2.request('/api/users/lan-migration/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://192.168.1.99:8000/lan/mig.zip', mode: 'merge' }),
      });
      expect(impRes.status).toBe(200);
      const imp = (await impRes.json()) as { ok: boolean; transport: string; imported: number };
      expect(imp.ok).toBe(true);
      expect(imp.transport).toBe('extension-bridge');
      expect((await dstStore.get<{ theme: string }>('kv', 'settings'))?.theme).toBe('LANTheme');
    } finally {
      delete (globalThis as any).__HOST_BRIDGE__;
    }
  });

  it('closes OPFS recovery point read/list/restore/delete lifecycle and stores media without base64', async () => {
    const opfsRoot = new Map<string, Map<string, Uint8Array>>();
    const makeDir = (name: string) => ({
      getDirectoryHandle: async (sub: string, opts?: { create?: boolean }) => {
        if (!opfsRoot.has(sub)) {
          if (!opts?.create) throw new Error('NotFound');
          opfsRoot.set(sub, new Map());
        }
        const bucket = opfsRoot.get(sub)!;
        return {
          getFileHandle: async (file: string, fopts?: { create?: boolean }) => {
            if (!bucket.has(file) && !fopts?.create) throw new Error('NotFound');
            return {
              createWritable: async () => {
                let buf = new Uint8Array(0);
                return {
                  write: async (data: Uint8Array) => { buf = new Uint8Array(data); },
                  close: async () => { bucket.set(file, buf); },
                };
              },
              getFile: async () => ({
                arrayBuffer: async () => {
                  const raw = bucket.get(file)!;
                  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
                },
              }),
            };
          },
          removeEntry: async (file: string) => { bucket.delete(file); },
          keys: async function* () { yield* bucket.keys(); },
        };
      },
    });
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { storage: { getDirectory: async () => makeDir('root') } },
    });

    try {
      const store = createStore();
      await store.set('kv', 'settings', { theme: 'Original' });
      const app = createVirtualApp({ store });

      // Upload avatar via data URL -> stored as raw binary (not base64 string)
      const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const upRes = await app.request('/api/avatars/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'hero.png', data: `data:image/png;base64,${tinyPngB64}` }),
      });
      expect(upRes.status).toBe(200);
      const rawAvatarRec = await store.get<{ storage: string; bytes: Uint8Array }>('avatars', 'hero.png');
      expect(rawAvatarRec?.storage).toBe('idb');
      expect(rawAvatarRec?.bytes).toBeInstanceOf(Uint8Array);

      // Export backup, mutate state, import to trigger OPFS recovery point
      const backupZip = await exportDefaultUserZip(store);
      await store.set('kv', 'settings', { theme: 'Mutated' });
      const impRes = await app.request('/api/users/restore?strategy=merge', { method: 'POST', body: new Uint8Array(backupZip) });
      const impJson = (await impRes.json()) as { recoveryId: string };
      expect(impJson.recoveryId).toMatch(/^recovery_/);

      // List recovery points -> stored in OPFS
      const listRes = await app.request('/api/users/recovery-points');
      const listJson = (await listRes.json()) as { points: Array<{ id: string; storage: string }> };
      expect(listJson.points.some((p) => p.id === impJson.recoveryId && p.storage === 'opfs')).toBe(true);

      // Restore from OPFS recovery point -> brings back 'Mutated'
      const restoreRes = await app.request(`/api/users/recovery-points/${impJson.recoveryId}/restore`, { method: 'POST' });
      expect(restoreRes.status).toBe(200);
      expect((await store.get<{ theme: string }>('kv', 'settings'))?.theme).toBe('Mutated');

      // Delete recovery point -> cleans up OPFS and IDB
      const delRes = await app.request(`/api/users/recovery-points/${impJson.recoveryId}`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
      const listAfter = (await (await app.request('/api/users/recovery-points')).json()) as { points: Array<{ id: string }> };
      expect(listAfter.points.some((p) => p.id === impJson.recoveryId)).toBe(false);
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else delete (globalThis as any).navigator;
    }
  });
});
