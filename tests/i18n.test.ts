import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getActiveLocale, isZhLocale, tLocale } from '../src/shim/i18n.js';
import { HOST_UI_I18N } from '../src/settings/host-settings-i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CJK_RE = /[\u4e00-\u9fff]/;

function stripTags(html: string): string {
  let prev: string;
  let cur = html;
  do {
    prev = cur;
    cur = cur.replace(/<[^>]+>/g, '');
  } while (cur !== prev);
  return cur;
}

describe('i18n runtime helper (src/shim/i18n.ts)', () => {
  const origLocalStorage = globalThis.localStorage;
  const origDocument = globalThis.document;
  const origNavigator = globalThis.navigator;

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: origLocalStorage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true, writable: true });
  });

  function mockEnv(opts: { storageLang?: string | null; throwStorage?: boolean; docLang?: string; navLang?: string }) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem(k: string) {
          if (opts.throwStorage) throw new Error('SecurityError');
          return k === 'language' ? (opts.storageLang ?? null) : null;
        },
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { documentElement: { lang: opts.docLang ?? '' } },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { language: opts.navLang ?? '' },
    });
  }

  it('prefers localStorage.language over document.lang and navigator.language', () => {
    mockEnv({ storageLang: 'zh-CN', docLang: 'en', navLang: 'en-US' });
    expect(getActiveLocale()).toBe('zh-cn');
    expect(isZhLocale()).toBe(true);
    expect(tLocale('中文', 'English')).toBe('中文');

    mockEnv({ storageLang: 'en-US', docLang: 'zh-CN', navLang: 'zh-CN' });
    expect(getActiveLocale()).toBe('en-us');
    expect(isZhLocale()).toBe(false);
    expect(tLocale('中文', 'English')).toBe('English');
  });

  it('falls back through documentElement.lang -> navigator.language -> en', () => {
    mockEnv({ storageLang: '', docLang: 'zh-TW', navLang: 'en-US' });
    expect(isZhLocale()).toBe(true);

    mockEnv({ storageLang: null, docLang: '', navLang: 'zh-Hans' });
    expect(isZhLocale()).toBe(true);

    mockEnv({ storageLang: null, docLang: '', navLang: 'ja-JP' });
    expect(getActiveLocale()).toBe('ja-jp');
    expect(isZhLocale()).toBe(false);

    mockEnv({ storageLang: null, docLang: '', navLang: '' });
    expect(getActiveLocale()).toBe('en');
    expect(isZhLocale()).toBe(false);
  });

  it('recovers cleanly when localStorage throws SecurityError', () => {
    mockEnv({ throwStorage: true, docLang: '', navLang: 'zh-CN' });
    expect(isZhLocale()).toBe(true);
  });
});

describe('docs-site single-entry i18n invariants', () => {
  const docsDir = path.join(ROOT, 'docs-site');
  const htmlPath = path.join(docsDir, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  it('forbids split *_cn.html / *_zh.html pages in docs-site/', () => {
    const files = fs.readdirSync(docsDir);
    expect(files).toEqual(['index.html']);
    expect(files.some((f) => /_(cn|zh)\.html$/i.test(f))).toBe(false);
  });

  it('has zero stale index_cn.html references across workflows, scripts, README, and docs-site', () => {
    const targets = [
      path.join(ROOT, '.github', 'workflows', 'sync-upstream.yml'),
      path.join(ROOT, 'scripts', 'generate-docs.mjs'),
      path.join(ROOT, 'README.md'),
      path.join(ROOT, 'README_cn.md'),
      htmlPath,
    ];
    for (const file of targets) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `stale index_cn.html in ${path.relative(ROOT, file)}`).not.toContain('index_cn.html');
    }
  });

  it('has exact 1:1 parity between data-lang="zh" and data-lang="en" blocks with zero empty entries', () => {
    const zhMatches = [...html.matchAll(/<([a-z0-9]+)\s+data-lang="zh">([\s\S]*?)<\/\1>/gi)];
    const enMatches = [...html.matchAll(/<([a-z0-9]+)\s+data-lang="en">([\s\S]*?)<\/\1>/gi)];
    expect(zhMatches.length).toBeGreaterThan(40);
    expect(zhMatches.length).toBe(enMatches.length);
    for (const m of zhMatches) {
      expect(stripTags(m[2]).trim().length).toBeGreaterThan(0);
    }
    for (const m of enMatches) {
      const text = stripTags(m[2]).trim();
      expect(text.length).toBeGreaterThan(0);
      // Only the language toggle button itself is allowed to show "中文" while in English mode
      if (text !== '中文') {
        expect(CJK_RE.test(text), `CJK leaked inside data-lang="en": ${text}`).toBe(false);
      }
    }
  });

  it('includes instant CSS visibility rules, URL ?lang= + localStorage + navigator auto-detection, and toggle button', () => {
    expect(html).toContain('html[data-lang="zh"] [data-lang="en"]');
    expect(html).toContain('html[data-lang="en"] [data-lang="zh"]');
    expect(html).toContain("params.get('lang')");
    expect(html).toContain('navigator.languages');
    expect(html).toContain('id="lang-toggle"');
    expect(html).toContain(`PureLuker Docs · v${pkg.version}`);
  });

  it('resolves every internal #anchor link to an existing id in the page', () => {
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const hrefs = [...html.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(10);
    for (const target of hrefs) {
      expect(ids.has(target), `broken anchor #${target}`).toBe(true);
    }
  });

  it('contains zero private maintainer notes, secrets, or local machine paths', () => {
    const forbidden = /(NPM_TOKEN|OVSX_PAT|VSCE_PAT|AUR_SSH|9060xt|cachyos|\/home\/|待办|TODO|linuxdeploy)/i;
    expect(forbidden.test(html)).toBe(false);
    const compatMd = fs.readFileSync(path.join(ROOT, 'docs', 'CompatibilityMatrix.md'), 'utf8');
    expect(forbidden.test(compatMd)).toBe(false);
  });
});

describe('host-settings-ui i18n completeness (MV3 CSP-safe)', () => {
  const hostHtmlGen = fs.readFileSync(path.join(ROOT, 'scripts', 'build', 'host-settings-ui.mjs'), 'utf8');
  const hostTs = fs.readFileSync(path.join(ROOT, 'src', 'settings', 'host-settings-ui.ts'), 'utf8');

  it('has zero hardcoded CJK in host-settings-ui.mjs template and host-settings-ui.ts runtime', () => {
    expect(CJK_RE.test(hostHtmlGen.replace(/data-i18n="langToggle">中文</, ''))).toBe(false);
    expect(CJK_RE.test(hostTs)).toBe(false);
  });

  it('binds every data-i18n and data-i18n-placeholder key to a complete zh/en dictionary entry', () => {
    const keys = [
      ...[...hostHtmlGen.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]),
      ...[...hostHtmlGen.matchAll(/data-i18n-placeholder="([^"]+)"/g)].map((m) => m[1]),
    ];
    expect(keys.length).toBeGreaterThan(15);
    for (const k of keys) {
      const entry = HOST_UI_I18N[k];
      expect(entry, `missing HOST_UI_I18N key: ${k}`).toBeDefined();
      expect(entry.zh.trim().length).toBeGreaterThan(0);
      expect(entry.en.trim().length).toBeGreaterThan(0);
      if (k !== 'langToggle') {
        expect(CJK_RE.test(entry.en), `CJK leaked in HOST_UI_I18N.${k}.en: ${entry.en}`).toBe(false);
      }
    }
  });
});
