import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('PureLuker contract & esbuild bundle verification', () => {
  it('accounts for Luker API surface in shim/route-manifest.json', () => {
    const manifestPath = path.join(ROOT, 'shim', 'route-manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.totalRoutes).toBeGreaterThanOrEqual(100);
    expect(manifest.routes['/csrf-token']).toBe('implemented');
    expect(manifest.routes['/api/bootstrap']).toBe('implemented');
    expect(manifest.routes['/api/backends/chat-completions/generate']).toBe('implemented');
  });

  it('produces bundled web shim, isomorphic userscript, and MV3 extension', () => {
    const html = fs.readFileSync(path.join(ROOT, 'dist', 'web', 'index.html'), 'utf8');
    expect(html).toContain('<title>PureLuker</title>');
    expect(html).toContain('<base href="./">');
    expect(html).toContain('./pureluker-shim.js');
    expect(fs.existsSync(path.join(ROOT, 'dist', 'web', 'pureluker-shim.js'))).toBe(true);

    const us = fs.readFileSync(path.join(ROOT, 'dist', 'PureLuker.user.js'), 'utf8');
    expect(us).toContain('==UserScript==');
    expect(us).toContain('@updateURL');
    expect(us).toContain('@downloadURL');

    expect(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'background.js'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'content-launcher.js'))).toBe(true);
  });
});
