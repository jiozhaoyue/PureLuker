import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installGlobalSmartFetch, smartFetch } from '../src/shim/smart-fetch.js';
import { createVirtualApp } from '../src/shim/router.js';
import { MemoryStore } from '../src/shim/store.js';

describe('Hub bridge & third-party extension integration', () => {
  beforeEach(() => {
    const g = globalThis as Record<string, unknown>;
    delete g.__HOST_BRIDGE__;
    vi.restoreAllMocks();
  });

  it('never recurses when __HOST_BRIDGE__.fetch is installed by installGlobalSmartFetch', async () => {
    const mockFetch = vi.fn(async () => new Response('ok-direct', { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);

    installGlobalSmartFetch();
    const hb = (globalThis as any).__HOST_BRIDGE__;
    expect(hb.capabilities().cors).toBe(false);
    expect(hb.capabilities().crossOriginHttp).toBe(false);

    const res = await hb.fetch('https://example.com/ping');
    expect(res).toBeInstanceOf(Response);
    expect(await res.text()).toBe('ok-direct');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('decodes standard Web Response returned by external bridges (TCB compat)', async () => {
    (globalThis as any).__HOST_BRIDGE__ = {
      version: 1,
      transport: 'gm-xmlhttprequest',
      capabilities: () => ({
        cors: true,
        crossOriginHttp: true,
        customHeaders: true,
        streaming: true,
        webview: false,
        transport: 'gm-xmlhttprequest',
      }),
      fetch: vi.fn(async () => new Response('from-tcb', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })),
    };

    const res = await smartFetch('https://example.com/tcb');
    expect(res.ok).toBe(true);
    expect(res.transport).toBe('extension-bridge');
    expect(res.text()).toBe('from-tcb');
  });

  it('installs, discovers, serves from VFS, and deletes frontend extensions (binary-safe)', async () => {
    const store = new MemoryStore();
    const app = createVirtualApp({ store });

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const manifestJson = JSON.stringify({
      display_name: 'Mock Pack',
      js: 'index.js',
      css: 'style.css',
      version: '1.0.0',
    });

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/flat')) {
        return new Response(JSON.stringify({
          files: [
            { name: '/manifest.json' },
            { name: '/index.js' },
            { name: '/style.css' },
            { name: '/icon.png' },
          ],
        }), { status: 200 });
      }
      if (url.endsWith('/manifest.json')) return new Response(manifestJson, { status: 200 });
      if (url.endsWith('/index.js')) return new Response('export const ok = true;', { status: 200 });
      if (url.endsWith('/style.css')) return new Response('.x{}', { status: 200 });
      if (url.endsWith('/icon.png')) return new Response(pngBytes, { status: 200 });
      return new Response('not found', { status: 404 });
    }));

    const installRes = await app.request('/api/extensions/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/example/mock-pack' }),
    });
    expect(installRes.status).toBe(200);
    const installed = await installRes.json() as any;
    expect(installed.ok).toBe(true);
    expect(installed.folderName).toBe('mock-pack');

    const discoverRes = await app.request('/api/extensions/discover');
    const discovered = await discoverRes.json() as any[];
    expect(discovered).toEqual([
      expect.objectContaining({ type: 'local', name: 'third-party/mock-pack', display_name: 'Mock Pack' }),
    ]);

    const jsRes = await app.request('/scripts/extensions/third-party/mock-pack/index.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');
    expect(await jsRes.text()).toBe('export const ok = true;');

    const imgRes = await app.request('/scripts/extensions/third-party/mock-pack/icon.png');
    expect(imgRes.status).toBe(200);
    expect(new Uint8Array(await imgRes.arrayBuffer())).toEqual(pngBytes);

    const delRes = await app.request('/api/extensions/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'third-party/mock-pack' }),
    });
    expect((await delRes.json() as any).ok).toBe(true);
    expect(await (await app.request('/api/extensions/discover')).json()).toEqual([]);
  });
});
