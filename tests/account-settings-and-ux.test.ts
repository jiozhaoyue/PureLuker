import { describe, expect, it, afterEach } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { MemoryStore } from '../src/shim/store.js';

function withMockLocale(lang: string | null) {
  const prev = (globalThis as Record<string, unknown>).localStorage;
  if (lang === null) {
    delete (globalThis as Record<string, unknown>).localStorage;
  } else {
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => (k === 'language' ? lang : null),
    };
  }
  return () => {
    if (prev === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prev;
  };
}

describe('Settings patch persistence & snapshots', () => {
  it('applies Luker { operations } RFC 6902 patch and persists across reads', async () => {
    const store = new MemoryStore();
    const app = createVirtualApp({ store });

    const patchRes = await app.request('/api/settings/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operations: [
          { op: 'add', path: '/power_user/luker_onboarding_completed', value: ['message_notification'] },
          { op: 'add', path: '/power_user/theme', value: 'Dark' },
        ],
      }),
    });
    expect(patchRes.status).toBe(200);

    const getRes = await app.request('/api/settings/get', { method: 'POST' });
    const getBody = (await getRes.json()) as { settings: string };
    const parsed = JSON.parse(getBody.settings);
    expect(parsed.power_user?.luker_onboarding_completed).toEqual(['message_notification']);
    expect(parsed.power_user?.theme).toBe('Dark');
    expect(parsed.operations).toBeUndefined();

    const fieldsRes = await app.request('/api/settings/fields');
    const fieldsBody = (await fieldsRes.json()) as { groups: Array<{ id: string; etag: string }> };
    expect(fieldsBody.groups.length).toBe(1);
  });

  it('keeps load-snapshot read-only and returns { name, date, size } list', async () => {
    const store = new MemoryStore();
    const app = createVirtualApp({ store });

    await app.request('/api/settings/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ marker: 'v1' }),
    });
    const mkRes = await app.request('/api/settings/make-snapshot', { method: 'POST' });
    expect(mkRes.status).toBe(200);

    await app.request('/api/settings/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ marker: 'v2' }),
    });

    const listRes = await app.request('/api/settings/get-snapshots', { method: 'POST' });
    const list = (await listRes.json()) as Array<{ name: string; date: number; size: number }>;
    expect(list.length).toBe(1);
    expect(typeof list[0]!.name).toBe('string');
    expect(typeof list[0]!.date).toBe('number');
    expect(list[0]!.size).toBeGreaterThan(0);

    // Viewing snapshot MUST NOT overwrite live settings (v2)
    const viewRes = await app.request('/api/settings/load-snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: list[0]!.name }),
    });
    expect(viewRes.status).toBe(200);
    expect(JSON.parse(await viewRes.text())).toEqual({ marker: 'v1' });

    const stillV2 = JSON.parse(((await (await app.request('/api/settings/get', { method: 'POST' })).json()) as { settings: string }).settings);
    expect(stillV2).toEqual({ marker: 'v2' });

    // Restoring snapshot overwrites live settings back to v1
    const restoreRes = await app.request('/api/settings/restore-snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: list[0]!.name }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = JSON.parse(((await (await app.request('/api/settings/get', { method: 'POST' })).json()) as { settings: string }).settings);
    expect(restored).toEqual({ marker: 'v1' });
  });
});

describe('Frontend Account Settings (profile, avatar, name, password, storage)', () => {
  it('supports /api/users/me, avatar upload/reset, rename, password, reset-settings, and storage inspect', async () => {
    const store = new MemoryStore();
    const app = createVirtualApp({ store });

    const me1 = (await (await app.request('/api/users/me')).json()) as Record<string, unknown>;
    expect(me1.handle).toBe('default-user');
    expect(me1.avatar).toBe('img/user-default.png');
    expect(me1.password).toBe(false);

    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const avRes = await app.request('/api/users/change-avatar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', avatar: dataUrl }),
    });
    expect(avRes.status).toBe(200);

    const nmRes = await app.request('/api/users/change-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', name: 'Alice' }),
    });
    expect(nmRes.status).toBe(200);

    const me2 = (await (await app.request('/api/users/me')).json()) as Record<string, unknown>;
    expect(me2.avatar).toBe(dataUrl);
    expect(me2.name).toBe('Alice');

    // Remove custom avatar resets to default
    const rmAv = await app.request('/api/users/change-avatar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', avatar: '' }),
    });
    expect(rmAv.status).toBe(200);
    const me3 = (await (await app.request('/api/users/me')).json()) as Record<string, unknown>;
    expect(me3.avatar).toBe('img/user-default.png');

    // Password set & verify on reset-settings
    const pwRes = await app.request('/api/users/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', oldPassword: '', newPassword: 'secret' }),
    });
    expect(pwRes.status).toBe(200);

    const badReset = await app.request('/api/users/reset-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', password: 'wrong' }),
    });
    expect(badReset.status).toBe(403);

    const okReset = await app.request('/api/users/reset-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'default-user', password: 'secret' }),
    });
    expect(okReset.status).toBe(200);

    // Storage inspector root + drill-down
    await store.set('characters', 'hero.png', { name: 'Hero', avatar: 'hero.png' });
    const stRoot = (await (
      await app.request('/api/users/storage/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: [] }),
      })
    ).json()) as { entries: Array<{ key: string; childCount: number }> };
    const charCat = stRoot.entries.find((e) => e.key === 'characters');
    expect(charCat?.childCount).toBe(1);

    const stDrill = (await (
      await app.request('/api/users/storage/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: ['characters'] }),
      })
    ).json()) as { isLeaf: boolean; entries: Array<{ label: string }> };
    expect(stDrill.isLeaf).toBe(true);
    expect(stDrill.entries[0]?.label).toBe('hero.png');
  });
});

describe('Built-in extensions discovery, Sync v1 contract, and i18n errors', () => {
  let restoreLocale: (() => void) | null = null;
  afterEach(() => {
    restoreLocale?.();
    restoreLocale = null;
  });

  it('returns built-in system extensions with inline manifests in /api/extensions/discover', async () => {
    const app = createVirtualApp({
      store: new MemoryStore(),
      builtinExtensions: [
        { name: 'memory-graph', manifest: { display_name: 'Memory Graph', js: 'index.js' } },
        { name: 'quick-reply', manifest: { display_name: 'Quick Reply', js: 'index.js' } },
      ],
    });
    const res = await app.request('/api/extensions/discover?includeManifests=true');
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ type: string; name: string; manifest?: { display_name: string } }>;
    expect(list.length).toBe(2);
    expect(list[0]).toMatchObject({ type: 'system', name: 'memory-graph', manifest: { display_name: 'Memory Graph' } });
    expect(list[1]).toMatchObject({ type: 'system', name: 'quick-reply', manifest: { display_name: 'Quick Reply' } });
  });

  it('returns valid /api/sync/v1/backends shape and localized availability/fallback messages', async () => {
    const app = createVirtualApp({ store: new MemoryStore() });

    const backendsRes = await app.request('/api/sync/v1/backends');
    expect(backendsRes.status).toBe(200);
    const b = (await backendsRes.json()) as Record<string, unknown>;
    expect(typeof b.backends).toBe('object');
    expect(typeof b.running).toBe('object');
    expect(typeof b.schedule).toBe('object');
    expect(typeof b.device).toBe('object');

    restoreLocale = withMockLocale('zh-cn');
    const availZh = (await (await app.request('/api/sync/v1/availability')).json()) as { available: boolean; reason: string };
    expect(availZh.available).toBe(false);
    expect(availZh.reason).toContain('纯前端');
    expect(availZh.reason).not.toContain('Requires persistent');

    const fallbackZh = (await (await app.request('/api/plugins/unknown/run', { method: 'POST' })).json()) as { error: string };
    expect(fallbackZh.error).toMatch(/[一-鿿]/);

    restoreLocale();
    restoreLocale = withMockLocale('en');
    const availEn = (await (await app.request('/api/sync/v1/availability')).json()) as { available: boolean; reason: string };
    expect(availEn.available).toBe(false);
    expect(availEn.reason).toContain('Pure-frontend');
  });
});
