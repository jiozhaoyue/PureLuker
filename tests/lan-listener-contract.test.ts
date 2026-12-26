import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createExpressBridge } from '../src/runtime/bridge/express-bridge.js';
import * as shimLanListener from '../src/runtime/shims/lan-listener.js';

describe('LAN Listener Upstream Contract Parity & /api/sync/v1/* Integration', () => {
  const tempRoots: string[] = [];

  afterAll(() => {
    for (const dir of tempRoots) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('matches 100% of upstream .upstream/src/lan-listener.js top-level exports and managedLanListener methods', async () => {
    // @ts-expect-error upstream JS module without .d.ts
    const upstreamMod = await import('../.upstream/src/lan-listener.js');
    const upstreamTopKeys = Object.keys(upstreamMod).filter((k) => k !== 'default');
    for (const key of upstreamTopKeys) {
      expect(typeof (shimLanListener as Record<string, unknown>)[key]).toBe(typeof (upstreamMod as Record<string, unknown>)[key]);
    }

    const upstreamManagedKeys = Object.keys(upstreamMod.managedLanListener);
    const shimManaged = shimLanListener.managedLanListener as Record<string, unknown>;
    for (const method of upstreamManagedKeys) {
      expect(typeof shimManaged[method], `Missing method managedLanListener.${method}`).toBe('function');
    }

    const empty = await shimLanListener.managedLanListener.reconcile();
    expect(empty).toEqual({ mode: 'disabled', active: false, endpoints: [], errors: [] });
    const ownerStatus = await shimLanListener.managedLanListener.getStatusForOwner({ handle: 'default-user' });
    expect(ownerStatus).toEqual({ mode: 'disabled', active: false, endpoints: [], errors: [] });
  });

  it('serves /api/sync/v1/backends, status, and DELETE /backends/:id under 50 concurrent requests with zero 500 errors', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-lan-test-'));
    tempRoots.push(tmpRoot);
    const cfgPath = path.join(tmpRoot, 'config.yaml');
    const userRoot = path.join(tmpRoot, 'user');
    fs.mkdirSync(userRoot, { recursive: true });
    fs.writeFileSync(cfgPath, 'listen: false\n', 'utf8');

    // @ts-expect-error upstream JS module without .d.ts
    const { initConfig } = await import('../.upstream/src/config-init.js');
    initConfig(cfgPath);

    // @ts-expect-error upstream JS module without .d.ts
    const { createBackendsRouter } = await import('../.upstream/src/endpoints/sync-backends.js');

    const app = express();
    app.use((req: any, _res: any, next: any) => {
      req.user = {
        profile: { handle: 'sync-contract-user', admin: true },
        directories: { root: userRoot },
      };
      next();
    });
    app.use(
      '/api/sync/v1',
      createBackendsRouter({
        lanListener: shimLanListener.managedLanListener as any,
      }),
    );
    const bridge = createExpressBridge(app as any);

    const reqs = Array.from({ length: 50 }, (_, idx) =>
      bridge.handleRequest(new Request(`http://127.0.0.1/api/sync/v1/${idx % 2 === 0 ? 'backends' : 'status'}`)),
    );
    const responses = await Promise.all(reqs);
    for (const res of responses) {
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toBeTypeOf('object');
    }

    const delRes = await bridge.handleRequest(
      new Request('http://127.0.0.1/api/sync/v1/backends/nonexistent-peer-id', { method: 'DELETE' }),
    );
    expect([204, 404]).toContain(delRes.status);
  });
});
