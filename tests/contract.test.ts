import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('PureLuker static Web/PWA bundle verification', () => {
  it('writes honest route contract manifest derived from actual Hono routes', () => {
    const reportPath = path.join(ROOT, 'shim', 'route-manifest.json');
    expect(fs.existsSync(reportPath)).toBe(true);
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report.source).toBe('actual-hono-router-routes');
    expect(report.routes && typeof report.routes === 'object').toBe(true);
    expect(report.implementedCount).toBeGreaterThan(60);
    expect(report.backendRequiredCount).toBeGreaterThan(50);
  });

  it('produces complete static Web/PWA output with rebranded i18n locales and docs', () => {
    const webDir = path.join(ROOT, 'dist', 'web');
    const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
    expect(html).toContain('pureluker-shim.js');
    expect(html).toContain('<title>PureLuker</title>');
    expect(html).toContain('<base href="./">');

    const zhLocale = fs.readFileSync(path.join(webDir, 'locales', 'zh-cn.json'), 'utf8');
    expect(zhLocale).toContain('PureLuker');

    const docsHtml = fs.readFileSync(path.join(webDir, 'docs', 'index.html'), 'utf8');
    expect(docsHtml).toContain('OpenAI');
    expect(docsHtml).toContain('PureLuker');

    for (const rel of [
      'pureluker-shim.js',
      'tiktoken.browser.js',
      'just-bash.browser.js',
      'lib.core.bundle.js',
      'lib.optional.bundle.js',
      'codemirror.bundle.js',
      'css/user.css',
      'backgrounds/__transparent.png',
      '.nojekyll',
      'favicon.svg',
      'favicon-dark.svg',
      'img/logo.png',
      'img/logo-dark.png',
      'img/logo-light.png',
      'docs/index.html',
    ]) {
      const full = path.join(webDir, rel);
      expect(fs.existsSync(full), `missing ${rel}`).toBe(true);
    }

    expect(fs.existsSync(path.join(webDir, 'pure-shim.js'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'dist', 'PureLuker.user.js'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'dist', 'extension'))).toBe(false);
  });
});
