import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { createExpressBridge } from '../src/runtime/bridge/express-bridge.js';

describe('ExpressBridge property-based tests (fast-check)', () => {
  it('preserves status, headers, query strings, and arbitrary binary bodies', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          method: fc.constantFrom('GET', 'POST', 'PUT', 'DELETE'),
          queryVal: fc.stringMatching(/^[a-zA-Z0-9_-]{1,16}$/),
          customHeader: fc.stringMatching(/^[a-zA-Z0-9_-]{1,24}$/),
          body: fc.uint8Array({ minLength: 0, maxLength: 512 }),
        }),
        async ({ method, queryVal, customHeader, body }) => {
          const bridge = createExpressBridge((req: any, res: any) => {
            const chunks: Uint8Array[] = [];
            req.on('data', (c: Uint8Array) => chunks.push(c));
            req.once('end', () => {
              res.setHeader('X-Echo-Header', String(req.headers['x-test-in'] || ''));
              res.setHeader('X-Echo-Method', String(req.method));
              res.setHeader('X-Echo-Url', String(req.url));
              const out = Buffer.concat(chunks);
              res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
              res.end(out);
            });
          });

          const req = new Request(`https://pureluker.local/api/echo?q=${queryVal}`, {
            method,
            headers: { 'X-Test-In': customHeader },
            body: method === 'GET' ? undefined : (body as BodyInit),
          });
          const res = await bridge.handleRequest(req);
          expect(res.status).toBe(200);
          expect(res.headers.get('x-echo-header')).toBe(customHeader);
          expect(res.headers.get('x-echo-method')).toBe(method);
          expect(res.headers.get('x-echo-url')).toBe(`/api/echo?q=${queryVal}`);

          const got = new Uint8Array(await res.arrayBuffer());
          const expected = method === 'GET' ? new Uint8Array(0) : body;
          expect(Buffer.compare(Buffer.from(got), Buffer.from(expected))).toBe(0);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('streams arbitrary multi-chunk payloads in exact order without loss', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ minLength: 1, maxLength: 40 }), { minLength: 1, maxLength: 15 }),
        async (parts) => {
          const bridge = createExpressBridge((_req: any, res: any) => {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            for (const p of parts) res.write(p);
            res.end();
          });
          const res = await bridge.handleRequest(new Request('https://pureluker.local/sse'));
          expect(res.status).toBe(200);
          expect(await res.text()).toBe(parts.join(''));
        },
      ),
      { numRuns: 40 },
    );
  });
});
