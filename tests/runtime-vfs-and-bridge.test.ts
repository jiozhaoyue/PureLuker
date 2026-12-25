import { describe, it, expect } from 'vitest';
import { vfs, writeFileAtomicSync } from '../src/runtime/vfs/index.js';
import * as cryptoShim from '../src/runtime/shims/crypto.js';
import { createExpressBridge } from '../src/runtime/bridge/express-bridge.js';

describe('Pure browser runtime adapter layer', () => {
  it('supports POSIX VFS read/write/readdir/rename/atomic write', () => {
    vfs.mkdirSync('/tmp/pl-unit-test', { recursive: true });
    writeFileAtomicSync('/tmp/pl-unit-test/a.txt', 'hello-vfs', 'utf8');
    expect(vfs.existsSync('/tmp/pl-unit-test/a.txt')).toBe(true);
    expect(vfs.readFileSync('/tmp/pl-unit-test/a.txt', 'utf8')).toBe('hello-vfs');
    vfs.renameSync('/tmp/pl-unit-test/a.txt', '/tmp/pl-unit-test/b.txt');
    expect(vfs.existsSync('/tmp/pl-unit-test/a.txt')).toBe(false);
    expect(vfs.readdirSync('/tmp/pl-unit-test')).toContain('b.txt');
    vfs.rmSync('/tmp/pl-unit-test', { recursive: true, force: true });
  });

  it('computes synchronous sha256/md5/hmac/scryptSync in crypto shim', () => {
    const sha = cryptoShim.createHash('sha256').update('abc').digest('hex');
    expect(sha).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const md5 = cryptoShim.createHash('md5').update('abc').digest('hex');
    expect(md5).toBe('900150983cd24fb0d6963f7d28e17f72');
    const key = cryptoShim.scryptSync('password', 'salt', 16);
    expect(key.length).toBe(16);
  });

  it('bridges Request/Response to Express-style handler including streaming chunks', async () => {
    const mockApp = (req: any, res: any) => {
      if (req.url === '/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"delta":"hi"}\n\n');
        res.end('data: [DONE]\n\n');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ method: req.method, url: req.url }));
    };
    const bridge = createExpressBridge(mockApp);
    const res1 = await bridge.handleRequest(new Request('https://pureluker.local/hello'));
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ method: 'GET', url: '/hello' });

    const res2 = await bridge.handleRequest(new Request('https://pureluker.local/stream'));
    expect(res2.status).toBe(200);
    expect(await res2.text()).toContain('data: {"delta":"hi"}');
  });
});
