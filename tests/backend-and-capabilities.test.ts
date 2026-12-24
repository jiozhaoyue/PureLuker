import { describe, expect, it, vi } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { GenerationTransportState } from '../src/shim/transport-state.js';
import { RemoteBackendClient } from '../src/shim/remote-backend-client.js';
import { NativeBackendClient } from '../src/shim/native-backend-client.js';
import { GenerationClient } from '../src/shim/generation-client.js';
import { replaceBrandInLocaleObject } from '../src/shim/branding.js';

describe('PureLuker capabilities & graceful degradation', () => {
  it('returns 501 with PURELUKER_BACKEND_REQUIRED for mutating backend-only routes including vfs/bash', async () => {
    const app = createVirtualApp();
    for (const route of ['/api/extensions/install', '/api/ai/vfs/bash']) {
      const res = await app.request(route, { method: 'POST' });
      expect(res.status).toBe(501);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.code).toBe('PURELUKER_BACKEND_REQUIRED');
      expect(body.docsUrl).toBe('./docs/#unavailable-features');
    }
  });

  it('returns empty typed arrays/objects for read-only discovery routes', async () => {
    const app = createVirtualApp();
    const extRes = await app.request('/api/extensions/discover');
    expect(extRes.status).toBe(200);
    expect(await extRes.json()).toEqual([]);

    const syncRes = await app.request('/api/sync/v1/status');
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as Record<string, unknown>;
    expect(syncBody.configured).toBe(false);
    expect(syncBody.available).toBe(false);
  });

  it('rebrands locale text recursively while preserving URLs and keys', () => {
    const input = {
      LukerKey: 'Welcome to Luker! Repo: https://github.com/funnycups/Luker and PureLuker.',
      nested: ['Use Luker anywhere', 'https://luker.cups.moe/docs'],
    };
    const out = replaceBrandInLocaleObject(input);
    expect(out.LukerKey).toBe('Welcome to PureLuker! Repo: https://github.com/funnycups/Luker and PureLuker.');
    expect(out.nested[0]).toBe('Use PureLuker anywhere');
    expect(out.nested[1]).toBe('https://luker.cups.moe/docs');
  });
});

describe('PureLuker transport adapters (remote proxy & native ST/Luker backend)', () => {
  it('connects to a pure-tavern-generation-proxy v1 server and forwards chat completions', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/v1/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'pure-tavern-remote-backend',
            protocol: 'pure-tavern-generation-proxy',
            protocolVersion: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/proxy')) {
        const payload = JSON.parse(String(init?.body || '{}'));
        expect(payload.protocol).toBe('pure-tavern-generation-proxy');
        expect(payload.protocolVersion).toBe(1);
        return new Response(
          JSON.stringify({ id: 'cmpl_test', choices: [{ message: { role: 'assistant', content: 'ok' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const state = new GenerationTransportState();
    state.setMode('remote');
    state.updateRemoteConfig('http://127.0.0.1:8000', 'secret-key');
    const remote = new RemoteBackendClient(mockFetch as typeof fetch, state);
    await remote.connect();

    const generation = new GenerationClient({ directFetch: mockFetch as typeof fetch, transportState: state, remoteClient: remote });
    const app = createVirtualApp({ generation, transportState: state });

    const res = await app.request('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        custom_url: 'https://api.example.com/v1',
        api_key: 'sk-test',
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('X-PureLuker-Transport')).toBe('remote');
  });

  it('connects to a native ST/Luker backend and forwards API calls', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/version')) {
        return new Response(JSON.stringify({ pkgVersion: '2.10.0' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/characters/all')) {
        return new Response(JSON.stringify([{ name: 'FromNative' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const state = new GenerationTransportState();
    state.setMode('native');
    state.updateNativeConfig('http://127.0.0.1:8000', 'tok-123');
    const native = new NativeBackendClient(mockFetch as typeof fetch, state);
    await native.connect();

    expect(state.getConnectedNative()?.version).toBe('2.10.0');
    const fwd = await native.forward('/api/characters/all', '', new Request('https://pureluker.local/api/characters/all'));
    expect(fwd.headers.get('X-PureLuker-Transport')).toBe('native');
    const rows = (await fwd.json()) as Array<{ name: string }>;
    expect(rows[0]?.name).toBe('FromNative');
  });
});
