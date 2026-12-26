import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { vfs } from '../src/runtime/vfs/index.js';
import { createExpressBridge } from '../src/runtime/bridge/express-bridge.js';
import { loadBrowserServerPlugins } from '../src/runtime/plugins/browser-plugin-loader.js';

describe('Browser pure-JS server plugin loader', () => {
  const dir = '/tmp/pl-plugin-test';

  beforeEach(() => {
    vfs.rmSync(dir, { recursive: true, force: true });
    vfs.mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    vfs.rmSync(dir, { recursive: true, force: true });
  });

  it('honestly classifies native-dep, CJS, and missing-entry plugins without crashing', async () => {
    vfs.mkdirSync(`${dir}/native-addon`, { recursive: true });
    vfs.writeFileSync(`${dir}/native-addon/package.json`, JSON.stringify({
      name: 'native-addon',
      main: 'index.js',
      dependencies: { 'better-sqlite3': '^11.0.0' },
    }));
    vfs.writeFileSync(`${dir}/native-addon/index.js`, 'export function init() {}');

    vfs.mkdirSync(`${dir}/cjs-plugin`, { recursive: true });
    vfs.writeFileSync(`${dir}/cjs-plugin/index.js`, 'const cp = require("child_process"); module.exports = { init() {} };');

    vfs.mkdirSync(`${dir}/missing-entry`, { recursive: true });
    vfs.writeFileSync(`${dir}/missing-entry/package.json`, JSON.stringify({ name: 'missing-entry', main: 'nope.js' }));

    vfs.mkdirSync(`${dir}/cjs-ext-plugin`, { recursive: true });
    vfs.writeFileSync(`${dir}/cjs-ext-plugin/package.json`, JSON.stringify({ name: 'cjs-ext-plugin', type: 'module', main: 'runtime/index.cjs' }));
    vfs.mkdirSync(`${dir}/cjs-ext-plugin/runtime`, { recursive: true });
    vfs.writeFileSync(`${dir}/cjs-ext-plugin/runtime/index.cjs`, 'export default {};');

    vfs.mkdirSync(`${dir}/cjs-type-plugin`, { recursive: true });
    vfs.writeFileSync(`${dir}/cjs-type-plugin/package.json`, JSON.stringify({ name: 'cjs-type-plugin', type: 'commonjs', main: 'index.js' }));
    vfs.writeFileSync(`${dir}/cjs-type-plugin/index.js`, 'module.exports = {};');

    const mockApp = { use() {} };
    const reports = await loadBrowserServerPlugins(mockApp, dir);
    const byId = Object.fromEntries(reports.map((r) => [r.id, r]));

    expect(byId['native-addon']?.status).toBe('unsupported_native');
    expect(byId['cjs-plugin']?.status).toBe('unsupported_native');
    expect(byId['cjs-ext-plugin']?.status).toBe('unsupported_native');
    expect(byId['cjs-type-plugin']?.status).toBe('unsupported_native');
    expect(byId['missing-entry']?.status).toBe('error');
  });

  it('loads a pure-JS ESM server plugin exporting info + init(router) and mounts its routes', async () => {
    vfs.mkdirSync(`${dir}/hello-esm`, { recursive: true });
    vfs.writeFileSync(`${dir}/hello-esm/package.json`, JSON.stringify({ name: 'hello-esm', main: 'index.js' }));
    vfs.writeFileSync(`${dir}/hello-esm/index.js`, `
      export const info = { id: 'hello-esm', name: 'Hello ESM' };
      export async function init(router) {
        router.get('/ping', (_req, res) => res.json({ pong: true }));
      }
    `);

    const app = express();
    const reports = await loadBrowserServerPlugins(app, dir);
    const report = reports.find((r) => r.id === 'hello-esm');
    expect(report?.status).toBe('loaded');

    const bridge = createExpressBridge(app as any);
    const pingRes = await bridge.handleRequest(new Request('http://127.0.0.1/api/plugins/hello-esm/ping'));
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ pong: true });
  });
});
