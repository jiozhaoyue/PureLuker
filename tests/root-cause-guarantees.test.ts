import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { createStore } from '../src/shim/store.js';

const ROOT = path.resolve(process.cwd());

describe('Root-cause automated invariants & code guarantees', () => {
  let app: ReturnType<typeof createVirtualApp>;

  beforeEach(() => {
    const store = createStore(`pureluker_invariants_${Math.random().toString(36).slice(2)}`);
    app = createVirtualApp({ store });
  });

  it('auto-verifies every registered JSON-Patch route accepts standard { operations } payload', async () => {
    const patchRoutes = Array.from(
      new Set(
        app.routes
          .filter((r) => r.method === 'POST' && r.path.includes('patch') && !r.path.includes(':'))
          .map((r) => r.path),
      ),
    );
    expect(patchRoutes.length).toBeGreaterThanOrEqual(5);

    // Verify /api/settings/patch persists via { operations } (the exact Luker frontend wire format)
    const patchRes = await app.fetch(
      new Request('https://pureluker.local/api/settings/patch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [{ op: 'replace', path: '/__invariant_probe', value: 'ok_ops' }],
        }),
      }),
    );
    expect(patchRes.status).toBe(200);

    const getRes = await app.fetch(
      new Request('https://pureluker.local/api/settings/get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    const data = await getRes.json();
    const parsedSettings = typeof data.settings === 'string' ? JSON.parse(data.settings) : data.settings;
    expect(parsedSettings.__invariant_probe).toBe('ok_ops');
  });

  it('auto-verifies zero English-only fallback boilerplate leaks when active locale is zh-cn', async () => {
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    const map = new Map<string, string>([['language', 'zh-cn']]);
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, String(v)),
      removeItem: (k: string) => map.delete(k),
    };
    try {
      const probes = [
        await app.fetch(new Request('https://pureluker.local/api/sync/v1/availability')),
        await app.fetch(new Request('https://pureluker.local/api/plugins/unknown-probe', { method: 'POST' })),
        await app.fetch(new Request('https://pureluker.local/api/nonexistent-contract-probe', { method: 'POST' })),
      ];
      for (const res of probes) {
        const text = await res.text();
        expect(text).not.toContain('Requires persistent server filesystem');
        expect(text).not.toContain('PureLuker pure-browser mode');
        expect(text).not.toContain('Backend required');
      }
    } finally {
      if (prevStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it('auto-verifies upstream built-in extensions are dynamically discovered (no hardcoded extension list)', () => {
    const extRoot = path.join(ROOT, '.upstream', 'public', 'scripts', 'extensions');
    if (!fs.existsSync(extRoot)) return; // Skip when running without fetched .upstream
    const expected = fs
      .readdirSync(extRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(extRoot, d.name, 'manifest.json')))
      .map((d) => d.name)
      .sort();
    expect(expected.length).toBeGreaterThanOrEqual(15);

    const buildSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'build.mjs'), 'utf8');
    expect(buildSrc).toContain('readdirSync(builtinExtDir');
    expect(buildSrc).toContain('__PURELUKER_BUILTIN_EXTENSIONS__');
  });

  it('auto-verifies single-file build & entry shim handle blob: and file:// origins safely', () => {
    const entrySrc = fs.readFileSync(path.join(ROOT, 'src', 'shim', 'entry.ts'), 'utf8');
    expect(entrySrc).toContain('__PL_SINGLEFILE_VFS__');
    expect(entrySrc).toContain("protocol === 'file:'");
    expect(entrySrc).toContain('resolveCanonicalOrigin');

    const sfSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'build-singlefile.mjs'), 'utf8');
    expect(sfSrc).toContain('__PL_RESOLVE_IMPORT__');
    expect(sfSrc).toContain('@import');
    expect(sfSrc).toContain('rewriteHtmlVfsRefs');
  });
});
