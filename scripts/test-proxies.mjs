import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT } from './targets.mjs';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/v1/health`);
      if (res.ok) return await res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for proxy health at ${baseUrl}`);
}

async function startMockUpstream() {
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      method: req.method,
      path: req.url,
      echoHeader: req.headers['x-test-header'] || '',
      body,
    }));
  });
  const port = await getFreePort();
  await new Promise((resolve) => srv.listen(port, '127.0.0.1', resolve));
  return { server: srv, url: `http://127.0.0.1:${port}/echo` };
}

async function testProxyRuntime({ name, cmd, args, env, expectedRuntime, testSsrf = false }) {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const upstream = await startMockUpstream();
  const proc = spawn(cmd, args, {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout?.on('data', (d) => { logs = (logs + d.toString('utf8')).slice(-2000); });
  proc.stderr?.on('data', (d) => { logs = (logs + d.toString('utf8')).slice(-2000); });

  try {
    const health = await waitForHealth(baseUrl);
    assert.equal(health.ok, true, `${name}: health.ok`);
    assert.equal(health.protocol, 'pure-luker-generation-proxy', `${name}: protocol`);
    assert.equal(health.protocolVersion, 1, `${name}: protocolVersion`);
    assert.equal(health.runtime, expectedRuntime, `${name}: runtime`);

    // 401 check when PURELUKER_PROXY_KEY is configured
    const unauthRes = await fetch(`${baseUrl}/v1/proxy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: upstream.url, method: 'POST', body: '{}' }),
    });
    assert.equal(unauthRes.status, 401, `${name}: missing key must return 401`);

    // Authorized forwarding with custom header + base64 body
    const rawPayload = JSON.stringify({ hello: name });
    const proxyRes = await fetch(`${baseUrl}/v1/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PureLuker-Proxy-Key': 'ci-secret-key',
      },
      body: JSON.stringify({
        url: upstream.url,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Test-Header': 'pl-proxy-ok' },
        bodyBase64: Buffer.from(rawPayload, 'utf8').toString('base64'),
      }),
    });
    assert.equal(proxyRes.status, 200, `${name}: proxy forward status (${logs})`);
    assert.equal(proxyRes.headers.get('x-upstream-status'), '200', `${name}: X-Upstream-Status header`);
    const echoed = await proxyRes.json();
    assert.equal(echoed.echoHeader, 'pl-proxy-ok', `${name}: custom header forwarded`);
    assert.equal(echoed.body, rawPayload, `${name}: bodyBase64 forwarded`);

    // Invalid URL rejected with 400
    const badRes = await fetch(`${baseUrl}/v1/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ci-secret-key',
      },
      body: JSON.stringify({ url: 'ftp://invalid.local/file' }),
    });
    assert.equal(badRes.status, 400, `${name}: non-http(s) url must return 400`);

    if (testSsrf) {
      // Unkeyed node proxy must reject private/loopback upstream targets by default
      const ssrfPort = await getFreePort();
      const ssrfProc = spawn(cmd, args, {
        env: { ...process.env, HOST: '127.0.0.1', PORT: String(ssrfPort), PURELUKER_PROXY_KEY: '', ALLOW_PRIVATE_UPSTREAM: '0' },
        stdio: 'ignore',
      });
      try {
        await waitForHealth(`http://127.0.0.1:${ssrfPort}`);
        const ssrfRes = await fetch(`http://127.0.0.1:${ssrfPort}/v1/proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: upstream.url, method: 'GET' }),
        });
        assert.equal(ssrfRes.status, 403, `${name}: unkeyed SSRF target must return 403`);
      } finally {
        ssrfProc.kill('SIGTERM');
      }
    }

    console.log(`[proxy-test] PASS: ${name}`);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 100));
    upstream.server.close();
  }
}

async function main() {
  // 1. Node stateless proxy (always runs)
  await testProxyRuntime({
    name: 'node',
    cmd: process.execPath,
    args: [path.join(ROOT, 'proxy', 'node', 'server.mjs')],
    env: { PURELUKER_PROXY_KEY: 'ci-secret-key', ALLOW_PRIVATE_UPSTREAM: '1' },
    expectedRuntime: 'node',
    testSsrf: true,
  });

  // 2. Python syntax check without polluting __pycache__/ inside the repo
  const pyCheck = spawnSync(
    'python3',
    ['-B', '-c', 'import ast, sys; ast.parse(open(sys.argv[1], "rb").read(), sys.argv[1])', path.join(ROOT, 'proxy', 'python', 'app.py')],
    { encoding: 'utf8' },
  );
  if (pyCheck.status !== 0) {
    throw new Error(`Python proxy syntax check failed: ${pyCheck.stderr}`);
  }
  console.log('[proxy-test] PASS: python (ast.parse, no pyc side-effect)');

  // 3. Go vet + build + runtime smoke test when Go toolchain is present
  const goWhich = spawnSync('go', ['version'], { encoding: 'utf8' });
  if (goWhich.status === 0) {
    const goDir = path.join(ROOT, 'proxy', 'go');
    const vet = spawnSync('go', ['vet', './...'], { cwd: goDir, encoding: 'utf8' });
    if (vet.status !== 0) throw new Error(`Go vet failed: ${vet.stderr}`);
    const tmpBin = path.join(os.tmpdir(), `pl-proxy-go-${process.pid}`);
    try {
      const build = spawnSync('go', ['build', '-o', tmpBin, '.'], { cwd: goDir, encoding: 'utf8' });
      if (build.status !== 0) throw new Error(`Go build failed: ${build.stderr}`);
      await testProxyRuntime({
        name: 'go',
        cmd: tmpBin,
        args: [],
        env: { PURELUKER_PROXY_KEY: 'ci-secret-key' },
        expectedRuntime: 'go',
      });
    } finally {
      try { fs.rmSync(tmpBin, { force: true }); } catch {}
    }
  } else {
    console.log('[proxy-test] SKIP: go toolchain not installed');
  }
}

main().catch((err) => {
  console.error('[proxy-test] FAILED:', err);
  process.exit(1);
});
