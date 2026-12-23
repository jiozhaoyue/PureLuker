import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('route-manifest.json exists and accounts for Luker API surface', () => {
  const manifestPath = path.join(ROOT, 'shim', 'route-manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'shim/route-manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.totalRoutes >= 100, 'Expected full Luker route inventory');
  assert.equal(manifest.routes['/csrf-token'], 'implemented');
  assert.equal(manifest.routes['/api/bootstrap'], 'implemented');
  assert.equal(manifest.routes['/api/backends/chat-completions/generate'], 'implemented');
});

test('dist build output contains web, isomorphic userscript, and MV3 extension', () => {
  const indexHtmlPath = path.join(ROOT, 'dist', 'web', 'index.html');
  assert.ok(fs.existsSync(indexHtmlPath), 'dist/web/index.html must be built');
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.ok(html.includes('<title>PureLuker</title>'));
  assert.ok(html.includes('<base href="./">'));
  assert.ok(html.includes('./pureluker-shim/entry.js'));

  const usPath = path.join(ROOT, 'dist', 'PureLuker.user.js');
  assert.ok(fs.existsSync(usPath), 'dist/PureLuker.user.js must be built');
  const us = fs.readFileSync(usPath, 'utf8');
  assert.ok(us.includes('==UserScript=='));
  assert.ok(us.includes('@updateURL'));
  assert.ok(us.includes('@downloadURL'));
  assert.ok(us.includes('mountPureLukerOverlay'));

  assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'content-launcher.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'extension', 'web', 'pureluker-shim', 'entry.js')));
});
