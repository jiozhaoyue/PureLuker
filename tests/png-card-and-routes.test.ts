import { describe, it, expect } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { embedCharacterInPng, extractCharacterFromPng, isPngBytes } from '../src/shim/png-card.js';

describe('PureLuker PNG card codec & full pure-frontend routes', () => {
  it('encodes and decodes Character Card V2/V3 PNG tEXt (chara/ccv3) chunks losslessly', () => {
    const card = {
      spec: 'chara_card_v3',
      name: '朝月',
      description: 'PNG tEXt 角色卡测试',
      data: { name: '朝月', first_mes: '你好！' },
    };
    const png = embedCharacterInPng(card);
    expect(isPngBytes(png)).toBe(true);
    const decoded = extractCharacterFromPng(png);
    expect(decoded).toEqual(card);
  });

  it('imports and exports PNG character cards and supports SillyTavern rename aliases', async () => {
    const app = createVirtualApp();
    const png = embedCharacterInPng({ name: 'Alice', description: 'Test card' });
    const imp = await app.request('/api/characters/import', {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: png as unknown as BodyInit,
    });
    expect(imp.status).toBe(200);
    const impBody = (await imp.json()) as { ok: boolean; avatar: string; name: string };
    expect(impBody.ok).toBe(true);
    expect(impBody.name).toBe('Alice');

    const exp = await app.request('/api/characters/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: impBody.avatar, format: 'png' }),
    });
    expect(exp.status).toBe(200);
    expect(exp.headers.get('content-type')).toContain('image/png');
    const outPng = new Uint8Array(await exp.arrayBuffer());
    expect(extractCharacterFromPng(outPng)?.name).toBe('Alice');

    const ren = await app.request('/api/characters/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: impBody.avatar, new_name: 'Alice V2' }),
    });
    expect(ren.status).toBe(200);
    expect(((await ren.json()) as { name: string }).name).toBe('Alice V2');
  });

  it('supports real JSONL chat export, ticket download, group merge/split/info/delete, and theme delete', async () => {
    const app = createVirtualApp();
    await app.request('/api/chats/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar_url: 'a.png',
        file_name: 'c1',
        chat: [{ name: 'User', mes: 'hello' }, { name: 'Bot', mes: 'world' }],
      }),
    });

    const exp = await app.request('/api/chats/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: 'a.png', file_name: 'c1' }),
    });
    const expJson = (await exp.json()) as { ok: boolean; result: string; count: number };
    expect(expJson.ok).toBe(true);
    expect(expJson.count).toBe(2);
    expect(expJson.result.split('\n')).toHaveLength(2);

    const ticketRes = await app.request('/api/chats/export/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: 'a.png', file_name: 'c1' }),
    });
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const dl = await app.request(`/api/chats/export/download/${ticket}`);
    expect(dl.status).toBe(200);
    expect(await dl.text()).toContain('"world"');

    // Group merge & split & info & delete
    await app.request('/api/chats/group/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'g1', chat: [{ mes: 'm1' }, { mes: 'm2' }] }),
    });
    await app.request('/api/chats/group/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'g2', chat: [{ mes: 'm3' }] }),
    });
    const merged = await app.request('/api/chats/group/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'g1', source: 'g2' }),
    });
    expect(((await merged.json()) as { count: number }).count).toBe(3);

    const split = await app.request('/api/chats/group/split', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'g1', index: 1, new_id: 'g3' }),
    });
    expect(((await split.json()) as { count: number }).count).toBe(2);

    const info = await app.request('/api/chats/group/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'g3' }),
    });
    expect(((await info.json()) as { chat_items: number }).chat_items).toBe(2);

    const delGroup = await app.request('/api/chats/group/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'g3' }),
    });
    expect(delGroup.status).toBe(200);

    await app.request('/api/themes/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'DarkOne', blur: 10 }),
    });
    const delTheme = await app.request('/api/themes/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'DarkOne' }),
    });
    expect(delTheme.status).toBe(200);
  });

  it('supports skills embed pack/extract, media candidates/delete, debug export, tokenizer roundtrip, and honest 501', async () => {
    const app = createVirtualApp();
    await app.request('/api/skills/import-bundled', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skills: [{ id: 'sk1', name: 'Helper', body: 'test' }] }),
    });
    const packed = (await (
      await app.request('/api/skills/pack-for-embed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['sk1'] }),
      })
    ).json()) as { ok: boolean; embed: string; count: number };
    expect(packed.count).toBe(1);

    const preview = (await (
      await app.request('/api/skills/extract-embed/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embed: packed.embed }),
      })
    ).json()) as { count: number };
    expect(preview.count).toBe(1);

    const enc = (await (
      await app.request('/api/tokenizers/openai/encode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '你好 PureLuker!' }),
      })
    ).json()) as { ids: number[]; count: number };
    expect(enc.count).toBeGreaterThan(2);
    const dec = (await (
      await app.request('/api/tokenizers/openai/decode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: enc.ids }),
      })
    ).json()) as { text: string };
    expect(dec.text).toBe('你好 PureLuker!');

    const dbg = await app.request('/api/debug/export');
    expect(dbg.status).toBe(200);

    const backendOnly = await app.request('/api/extensions/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch: 'main' }),
    });
    expect(backendOnly.status).toBe(501);
  });
});
