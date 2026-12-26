import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { vfs } from '../src/runtime/vfs/index.js';
import { installGitHubExtensionViaCorsApi, parseGitHubRepoUrl } from '../src/runtime/shims/github-archive-installer.js';
import { smartFetch, smartFetchResponse } from '../src/shim/smart-fetch.js';

describe('GitHub CORS-Safe Installer & SmartFetch Patch-Isolation', () => {
  it('installs a GitHub repo via CORS-capable REST/Raw APIs into VFS without github.com Smart HTTP', async () => {
    vfs.resetWritable();
    const targetDir = '/app/data/default-user/extensions/st-pack-transfer';
    vfs.mkdirSync('/app/data/default-user/extensions', { recursive: true });

    const seenUrls: string[] = [];
    const fakeFetch = async (url: string) => {
      seenUrls.push(url);
      if (url === 'https://api.github.com/repos/jiozhaoyue/st-pack-transfer') {
        return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/jiozhaoyue/st-pack-transfer/branches/main') {
        return new Response(JSON.stringify({ commit: { sha: 'deadbeef1234567890' } }), { status: 200 });
      }
      if (url.includes('/git/trees/deadbeef1234567890')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'manifest.json', type: 'blob', size: 120 },
              { path: 'index.js', type: 'blob', size: 48 },
              { path: '../evil-traversal.js', type: 'blob', size: 12 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/manifest.json')) {
        return new Response(JSON.stringify({ display_name: 'ST Pack Transfer', author: 'jiozhaoyue', version: '1.0.0', js: 'index.js' }), { status: 200 });
      }
      if (url.endsWith('/index.js')) {
        return new Response('console.log("ok");', { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const res = await installGitHubExtensionViaCorsApi({
      url: 'https://github.com/jiozhaoyue/st-pack-transfer',
      targetDir,
      fetchImpl: fakeFetch,
    });

    expect(res.display_name).toBe('ST Pack Transfer');
    expect(res.branch).toBe('main');
    expect(seenUrls.every((u) => !u.includes('/info/refs?service=git-upload-pack'))).toBe(true);
    expect(vfs.existsSync(`${targetDir}/manifest.json`)).toBe(true);
    expect(vfs.existsSync(`${targetDir}/index.js`)).toBe(true);
    expect(vfs.readFileSync(`${targetDir}/.git/HEAD`, 'utf8')).toContain('refs/heads/main');
    expect(vfs.existsSync('/app/data/default-user/evil-traversal.js')).toBe(false);
    expect(parseGitHubRepoUrl('https://gitlab.com/a/b')).toBeNull();
  });

  it('bypasses post-boot globalThis.fetch monkey-patches in smartFetch/smartFetchResponse', async () => {
    const origFetch = globalThis.fetch;
    let monkeyPatchHits = 0;
    // Install a hostile post-boot monkey-patch that simulates third-party extensions hooking window.fetch
    globalThis.fetch = async () => {
      monkeyPatchHits++;
      throw new Error('Monkey-patched globalThis.fetch must not be re-entered by smartFetch!');
    };
    try {
      // Wait: in Node test env rawNativeFetch captured original Vitest/undici fetch at module import time.
      // Calling localhost unreachable port will fail at network level WITHOUT hitting monkeyPatchHits!
      await expect(smartFetch('http://127.0.0.1:1/unreachable')).rejects.toThrow();
      await expect(smartFetchResponse('http://127.0.0.1:1/unreachable')).rejects.toThrow();
      expect(monkeyPatchHits).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('retries transient 503 responses and caches recovered responses in generated dist/web/sw.js', async () => {
    const swPath = path.resolve(process.cwd(), 'dist', 'web', 'sw.js');
    expect(fs.existsSync(swPath), `missing built ${swPath}; run npm run build first`).toBe(true);
    const swCode = fs.readFileSync(swPath, 'utf8');

    const listeners: Record<string, (ev: any) => void> = {};
    const cachePutCalls: string[] = [];
    const waitUntilPromises: Array<Promise<unknown>> = [];
    let attempt = 0;

    const sandbox = {
      URL,
      Request,
      Response,
      AbortSignal,
      Set,
      Promise,
      setTimeout: (fn: () => void) => { fn(); return 0; },
      self: {
        location: { origin: 'https://jiozhaoyue.github.io' },
        skipWaiting: () => {},
        clients: { claim: () => {} },
        addEventListener: (ev: string, fn: (e: any) => void) => { listeners[ev] = fn; },
      },
      caches: {
        open: async () => ({
          addAll: async () => {},
          put: async (req: any) => { cachePutCalls.push(String(req.url || req)); },
        }),
        keys: async () => [],
        match: async () => undefined,
      },
      fetch: async () => {
        attempt++;
        if (attempt <= 2) return new Response('Service Unavailable', { status: 503 });
        return new Response('export const ok = true;', { status: 200, headers: { 'Content-Type': 'application/javascript' } });
      },
    };
    vm.runInNewContext(swCode, sandbox);

    expect(typeof listeners.fetch).toBe('function');
    let responded: Response | null = null;
    const fetchEvent = {
      request: new Request('https://jiozhaoyue.github.io/PureLuker/_assets/ext.workbench.test.js'),
      respondWith: (p: Promise<Response>) => { responded = p as any; },
      waitUntil: (p: Promise<unknown>) => { waitUntilPromises.push(p); },
    };
    listeners.fetch(fetchEvent);
    const finalRes = await (responded as unknown as Promise<Response>);
    await Promise.all(waitUntilPromises);
    expect(attempt).toBe(3);
    expect(finalRes.status).toBe(200);
    expect(cachePutCalls).toEqual(['https://jiozhaoyue.github.io/PureLuker/_assets/ext.workbench.test.js']);
  });

  it('serves third-party extension assets from singleton IndexedDB handle in generated dist/web/sw.js', async () => {
    const swPath = path.resolve(process.cwd(), 'dist', 'web', 'sw.js');
    expect(fs.existsSync(swPath)).toBe(true);
    const swCode = fs.readFileSync(swPath, 'utf8');

    const listeners: Record<string, (ev: any) => void> = {};
    const vfsBytes = new TextEncoder().encode('console.log("from-idb");');
    let idbOpenCount = 0;

    const sandbox = {
      URL,
      Request,
      Response,
      AbortSignal,
      Set,
      Promise,
      Uint8Array,
      indexedDB: {
        open: () => {
          idbOpenCount++;
          const req: any = {};
          queueMicrotask(() => {
            req.result = {
              objectStoreNames: { contains: (n: string) => n === 'vfs' },
              close: () => {},
              transaction: () => ({
                objectStore: () => ({
                  get: (key: string) => {
                    const gReq: any = {};
                    queueMicrotask(() => {
                      gReq.result = key === '/app/public/scripts/extensions/third-party/my-ext/index.js'
                        ? { kind: 'file', bytes: vfsBytes }
                        : null;
                      gReq.onsuccess?.();
                    });
                    return gReq;
                  },
                }),
              }),
            };
            req.onsuccess?.();
          });
          return req;
        },
      },
      self: {
        location: { origin: 'https://jiozhaoyue.github.io' },
        skipWaiting: () => {},
        clients: { claim: () => {} },
        addEventListener: (ev: string, fn: (e: any) => void) => { listeners[ev] = fn; },
      },
      caches: {
        open: async () => ({ addAll: async () => {}, put: async () => {} }),
        keys: async () => [],
        match: async () => undefined,
      },
      fetch: async () => new Response('network fallback', { status: 404 }),
    };
    vm.runInNewContext(swCode, sandbox);

    const fetchExt = async () => {
      let responded: Promise<Response> | null = null;
      listeners.fetch({
        request: new Request('https://jiozhaoyue.github.io/PureLuker/scripts/extensions/third-party/my-ext/index.js'),
        respondWith: (p: Promise<Response>) => { responded = p; },
      });
      return await responded!;
    };

    const [r1, r2] = await Promise.all([fetchExt(), fetchExt()]);
    expect(r1.status).toBe(200);
    expect(await r1.text()).toContain('from-idb');
    expect(r2.status).toBe(200);
    // Singleton dbPromise ensures concurrent third-party extension reads only open IndexedDB once
    expect(idbOpenCount).toBe(1);
  });
});
