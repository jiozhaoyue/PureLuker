import { describe, it, expect, afterEach } from 'vitest';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  createTiktokenTokenizer,
  getTiktokenEncodingName,
  isTiktokenLoaded,
  preloadTiktokenEncoding,
} from '../src/runtime/shims/pkgs/tiktoken-adapter.js';
import { request as httpRequest } from '../src/runtime/shims/http.js';

describe('tiktoken-adapter lazy js-tiktoken integration', () => {
  const g = globalThis as Record<string, any>;
  const origHost = g.__PURELUKER_HOST__;
  const origOutbound = g.__PURELUKER_OUTBOUND_FETCH__;

  afterEach(() => {
    g.__PURELUKER_HOST__ = origHost;
    g.__PURELUKER_OUTBOUND_FETCH__ = origOutbound;
  });

  it('maps model ids to canonical BPE encodings', () => {
    expect(getTiktokenEncodingName('gpt-4o')).toBe('o200k_base');
    expect(getTiktokenEncodingName('gpt-4-turbo')).toBe('cl100k_base');
    expect(getTiktokenEncodingName('text-davinci-003')).toBe('p50k_base');
  });

  it('upgrades transparently to real js-tiktoken chunk when tiktokenUrl is configured', async () => {
    const chunkPath = path.resolve('dist/web/tiktoken.browser.js');
    g.__PURELUKER_HOST__ = { tiktokenUrl: pathToFileURL(chunkPath).href };

    const ok = await preloadTiktokenEncoding('gpt-4o');
    expect(ok).toBe(true);
    expect(isTiktokenLoaded()).toBe(true);

    const tok = createTiktokenTokenizer('gpt-4o');
    const encoded = tok.encode('Hello, PureLuker!');
    expect(encoded.length).toBeGreaterThan(2);
    // Real o200k_base token ids are non-sequential vocabulary ids, unlike fallback [1,2,3,...]
    expect(encoded).not.toEqual(encoded.map((_, i) => i + 1));
    const decoded = new TextDecoder().decode(tok.decode(encoded));
    expect(decoded).toBe('Hello, PureLuker!');
  });

  it('streams responses via __PURELUKER_OUTBOUND_FETCH__ and strips content-encoding/content-length', async () => {
    const seen: { url?: string; method?: string; body?: string } = {};
    g.__PURELUKER_OUTBOUND_FETCH__ = async (url: string, init?: RequestInit) => {
      seen.url = url;
      seen.method = init?.method;
      seen.body = init?.body ? new TextDecoder().decode(init.body as Uint8Array) : undefined;
      return new Response('pack-data-ok', {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-encoding': 'gzip',
          'content-length': '999',
          'x-test': '1',
        },
      });
    };

    const result = await new Promise<{ status: number; headers: Record<string, any>; body: string }>((resolve, reject) => {
      const req = httpRequest('https://example.invalid/repo.git/git-upload-pack', {
        method: 'POST',
        headers: { 'content-type': 'application/x-git-upload-pack-request' },
      }, (res: any) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end('0000want');
    });

    expect(seen.url).toBe('https://example.invalid/repo.git/git-upload-pack');
    expect(seen.method).toBe('POST');
    expect(seen.body).toBe('0000want');
    expect(result.status).toBe(200);
    expect(result.body).toBe('pack-data-ok');
    expect(result.headers['x-test']).toBe('1');
    expect(result.headers['content-encoding']).toBeUndefined();
    expect(result.headers['content-length']).toBeUndefined();
  });
});
