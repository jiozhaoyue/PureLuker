import { describe, it, expect } from 'vitest';
import { createVirtualApp } from '../src/shim/router.js';
import { MemoryStore } from '../src/shim/store.js';
import { GenerationClient, type ChatCompletionPayload } from '../src/shim/generation-client.js';

describe('PureLuker Hono virtual backend router', () => {
  it('handles /csrf-token, /version, and /api/storage/health', async () => {
    const app = createVirtualApp({ store: new MemoryStore() });
    const csrfRes = await app.request('/csrf-token');
    expect(csrfRes.status).toBe(200);
    expect((await csrfRes.json()).token).toBeTruthy();

    const verRes = await app.request('/version');
    expect(verRes.status).toBe(200);
    expect((await verRes.json()).pkgVersion).toBe('0.0.1');

    const health = await (await app.request('/api/storage/health')).json();
    expect(health.ok).toBe(true);
    expect(health.router).toBe('hono');
  });

  it('persists settings, characters, chats, patches, state, VFS, vectors, and secrets', async () => {
    const app = createVirtualApp({ store: new MemoryStore() });

    await app.request('/api/settings/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'dark', language: 'zh-cn' }),
    });
    await app.request('/api/settings/patch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'replace', path: '/theme', value: 'midnight' }] }),
    });
    const settingsRes = await (await app.request('/api/settings/get')).json();
    expect(JSON.parse(settingsRes.settings).theme).toBe('midnight');

    const charKey = await (
      await app.request('/api/characters/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ch_name: 'Soli', avatar_url: 'soli.png' }),
      })
    ).text();
    expect(charKey).toBe('soli.png');

    await app.request('/api/characters/batch-favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatars: ['soli.png'], fav: true }),
    });
    const allChars = await (await app.request('/api/characters/all')).json();
    expect(allChars).toHaveLength(1);
    expect(allChars[0].fav).toBe(true);

    await app.request('/api/chats/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar_url: 'soli.png',
        file_name: 'chat_1.jsonl',
        chat: [{ mes: 'hello' }],
      }),
    });
    await app.request('/api/chats/append', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar_url: 'soli.png',
        file_name: 'chat_1.jsonl',
        message: { mes: 'world' },
      }),
    });
    const searchRes = await (
      await app.request('/api/chats/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'world' }),
      })
    ).json();
    expect(searchRes.results).toHaveLength(1);

    // State & VFS for built-in plugins
    await app.request('/api/state/set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ namespace: 'memory-graph', data: { nodes: 2 } }),
    });
    const stateGet = await (
      await app.request('/api/state/get?namespace=memory-graph')
    ).json();
    expect(stateGet.data.nodes).toBe(2);

    await app.request('/api/ai/vfs/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/notes.md', content: 'hello world' }),
    });
    await app.request('/api/ai/vfs/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/notes.md', oldText: 'world', newText: 'pureluker' }),
    });
    const vfsRead = await (
      await app.request('/api/ai/vfs/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '/notes.md' }),
      })
    ).json();
    expect(vfsRead.content).toBe('hello pureluker');

    // Local vector store cosine query
    await app.request('/api/vector/insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collectionId: 'mem',
        items: [
          { hash: 'a', text: 'alpha', vector: [1, 0] },
          { hash: 'b', text: 'beta', vector: [0, 1] },
        ],
      }),
    });
    const vecRes = await (
      await app.request('/api/vector/query-by-vector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectionId: 'mem', vector: [0.9, 0.1], topK: 1 }),
      })
    ).json();
    expect(vecRes.results[0].id).toBe('a');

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

  it('forwards /api/backends/chat-completions/generate via standard OpenAI-compatible fetch', async () => {
    let capturedUrl = '';
    const capturedBodies: ChatCompletionPayload[] = [];
    const app = createVirtualApp({
      store: new MemoryStore(),
      generation: new GenerationClient({
        directFetch: async (input, init) => {
          capturedUrl = String(input);
          capturedBodies.push(JSON.parse(String(init?.body || '{}')) as ChatCompletionPayload);
          return new Response(
            JSON.stringify({
              choices: [{ message: { role: 'assistant', content: 'from-standard-openai' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    });

    const res = await app.request('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        custom_url: 'https://api.example.com/v1',
        api_key: 'sk-test',
        model: 'gemini-2.5-pro',
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.choices[0].message.content).toBe('from-standard-openai');
    expect(capturedUrl).toBe('https://api.example.com/v1/chat/completions');
    expect(capturedBodies[0]?.model).toBe('gemini-2.5-pro');
  });
});
