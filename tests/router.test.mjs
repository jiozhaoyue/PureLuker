import test from 'node:test';
import assert from 'node:assert/strict';
import { VirtualRouter } from '../shim/router.js';
import { MemoryStore } from '../shim/idb-store.js';
import { BridgeClient } from '../shim/bridge-client.js';

test('handshake: /csrf-token and /version respond cleanly', async () => {
  const router = new VirtualRouter({ store: new MemoryStore() });
  const csrfRes = await router.handle('/csrf-token');
  assert.equal(csrfRes.status, 200);
  const csrf = await csrfRes.json();
  assert.ok(csrf.token);

  const verRes = await router.handle('/version');
  assert.equal(verRes.status, 200);
  const ver = await verRes.json();
  assert.ok(ver.pkgVersion.includes('pureluker'));
});

test('CRUD: settings, characters, chats, worldinfo, and secrets persist in store', async () => {
  const router = new VirtualRouter({ store: new MemoryStore() });

  await router.handle('/api/settings/save', {
    method: 'POST',
    body: JSON.stringify({ theme: 'dark', language: 'zh-cn' }),
  });
  const settingsRes = await (await router.handle('/api/settings/get')).json();
  assert.equal(JSON.parse(settingsRes.settings).theme, 'dark');

  const charKey = await (
    await router.handle('/api/characters/create', {
      method: 'POST',
      body: JSON.stringify({ ch_name: 'Soli', avatar_url: 'soli.png' }),
    })
  ).text();
  assert.equal(charKey, 'soli.png');

  const allChars = await (await router.handle('/api/characters/all')).json();
  assert.equal(allChars.length, 1);
  assert.equal(allChars[0].name, 'Soli');

  await router.handle('/api/chats/save', {
    method: 'POST',
    body: JSON.stringify({
      avatar_url: 'soli.png',
      file_name: 'chat_1.jsonl',
      chat: [{ mes: 'hello' }, { mes: 'world' }],
    }),
  });
  const chat = await (
    await router.handle('/api/chats/get', {
      method: 'POST',
      body: JSON.stringify({ avatar_url: 'soli.png', file_name: 'chat_1.jsonl' }),
    })
  ).json();
  assert.equal(chat.length, 2);

  await router.handle('/api/worldinfo/edit', {
    method: 'POST',
    body: JSON.stringify({ name: 'lore_v1', data: { entries: { 0: { content: 'abc' } } } }),
  });
  const wi = await (
    await router.handle('/api/worldinfo/get', {
      method: 'POST',
      body: JSON.stringify({ name: 'lore_v1' }),
    })
  ).json();
  assert.equal(wi.entries['0'].content, 'abc');

  await router.handle('/api/secrets/write', {
    method: 'POST',
    body: JSON.stringify({ key: 'api_key_openai', value: 'sk-test' }),
  });
  const secretRead = await (
    await router.handle('/api/secrets/read', {
      method: 'POST',
      body: JSON.stringify({ key: 'api_key_openai' }),
    })
  ).json();
  assert.equal(secretRead.value, 'sk-test');
});

test('bridge handoff: routes /api/backends/chat-completions/generate to AIStudioBridge', async () => {
  let received = null;
  const mockBridge = {
    async chatCompletions(payload) {
      received = payload;
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'from-aistudio-bridge' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  };
  const router = new VirtualRouter({
    store: new MemoryStore(),
    bridge: new BridgeClient({ getBridge: () => mockBridge }),
  });

  const res = await router.handle('/api/backends/chat-completions/generate', {
    method: 'POST',
    body: JSON.stringify({
      chat_completion_source: 'aistudio_bridge',
      model: 'gemini-2.5-pro',
      messages: [{ role: 'user', content: 'ping' }],
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.choices[0].message.content, 'from-aistudio-bridge');
  assert.equal(received.model, 'gemini-2.5-pro');
});
