import { describe, it, expect } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { MemoryStore } from '../src/shim/store.js';
import { BridgeClient, type ChatCompletionPayload } from '../src/shim/bridge-client.js';

describe('PureLuker Hono virtual backend router', () => {
  it('handles /csrf-token, /version, and /api/storage/health', async () => {
    const app = createVirtualApp({ store: new MemoryStore() });
    const csrfRes = await app.request('/csrf-token');
    expect(csrfRes.status).toBe(200);
    expect((await csrfRes.json()).token).toBeTruthy();

    const verRes = await app.request('/version');
    expect(verRes.status).toBe(200);
    expect((await verRes.json()).pkgVersion).toContain('pureluker');

    const health = await (await app.request('/api/storage/health')).json();
    expect(health.ok).toBe(true);
    expect(health.router).toBe('hono');
  });

  it('persists settings, characters, chats, worldinfo, and secrets', async () => {
    const app = createVirtualApp({ store: new MemoryStore() });

    await app.request('/api/settings/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'dark', language: 'zh-cn' }),
    });
    const settingsRes = await (await app.request('/api/settings/get')).json();
    expect(JSON.parse(settingsRes.settings).theme).toBe('dark');

    const charKey = await (
      await app.request('/api/characters/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ch_name: 'Soli', avatar_url: 'soli.png' }),
      })
    ).text();
    expect(charKey).toBe('soli.png');

    const allChars = await (await app.request('/api/characters/all')).json();
    expect(allChars).toHaveLength(1);
    expect(allChars[0].name).toBe('Soli');

    await app.request('/api/chats/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar_url: 'soli.png',
        file_name: 'chat_1.jsonl',
        chat: [{ mes: 'hello' }, { mes: 'world' }],
      }),
    });
    const chat = await (
      await app.request('/api/chats/get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ avatar_url: 'soli.png', file_name: 'chat_1.jsonl' }),
      })
    ).json();
    expect(chat).toHaveLength(2);

    await app.request('/api/secrets/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'api_key_openai', value: 'sk-test' }),
    });
    const secret = await (
      await app.request('/api/secrets/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'api_key_openai' }),
      })
    ).json();
    expect(secret.value).toBe('sk-test');
  });

  it('forwards /api/backends/chat-completions/generate to AIStudioBridge', async () => {
    const captured: ChatCompletionPayload[] = [];
    const app = createVirtualApp({
      store: new MemoryStore(),
      bridge: new BridgeClient({
        getBridge: () => ({
          async chatCompletions(payload) {
            captured.push(payload);
            return new Response(
              JSON.stringify({
                choices: [{ message: { role: 'assistant', content: 'from-aistudio-bridge' } }],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
        }),
      }),
    });

    const res = await app.request('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_completion_source: 'aistudio_bridge',
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.choices[0].message.content).toBe('from-aistudio-bridge');
    expect(captured[0]?.model).toBe('gemini-2.5-pro');
  });
});
