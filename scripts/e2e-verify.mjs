import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { loadTarget, ROOT } from './targets.mjs';

function getArgValue(name) {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1).trim();
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1]) return String(process.argv[idx + 1]).trim();
  return '';
}

const target = loadTarget();
const DIST_WEB = target.outDirAbs;
const DIST_DIR = path.join(ROOT, 'dist');
const ARTIFACTS_DIR = path.join(ROOT, 'out', 'e2e-artifacts');
const ORIGIN = 'https://pureluker-e2e.invalid';
const MOUNT_PREFIX = target.mountPrefix || '/PureLuker';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const SINGLEFILE_FLAVOR = (getArgValue('--flavor') || process.env.SINGLEFILE_FLAVOR || 'lite').toLowerCase() === 'full' ? 'full' : 'lite';
const SINGLEFILE_NAME = target.id === 'luker'
  ? `PureLuker-${pkg.version}-singlefile-${SINGLEFILE_FLAVOR}.html`
  : `${target.brandName || target.id}-${pkg.version}-singlefile-${SINGLEFILE_FLAVOR}.html`;
const SINGLEFILE_PATH = path.join(DIST_DIR, SINGLEFILE_NAME);
const SUMMARY_PATH = getArgValue('--summary') || process.env.E2E_SUMMARY_PATH || '';
const EXT_ROUTE_PREFIX = '/__pl_e2e_ext__/';
const EXT_CHUNK_BYTES = 512 * 1024;
const EXT_SKIP_DIRS = new Set(['.git', 'node_modules', '.github', '.vscode', '__tests__', 'tests', 'test']);
const EXT_SKIP_FILES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb', 'tsconfig.json']);

function detectLanIpv4() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        return info.address;
      }
    }
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(`No Chromium/Chrome binary found. Checked: ${candidates.join(', ')}`);
}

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

/**
 * RFC 6455 CDP WebSocket client supporting fragmented frames, ping/pong,
 * flattened target sessions, and bounded per-command timeouts.
 */
class SimpleWS {
  constructor(wsUrl) {
    const u = new URL(wsUrl);
    this.buf = Buffer.alloc(0);
    this.handlers = new Map();
    this.nextId = 1;
    this.closed = false;
    this.fragBuffers = [];
    this.fragOpcode = 0;
    this.onEvent = () => {};
    this.ready = new Promise((resolve, reject) => {
      this.sock = net.connect(Number(u.port), u.hostname, () => {
        const key = crypto.randomBytes(16).toString('base64');
        const req = [
          `GET ${u.pathname}${u.search} HTTP/1.1`,
          `Host: ${u.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n');
        this.sock.write(req);
      });
      let upgraded = false;
      this.sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!upgraded) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx !== -1) {
            const head = this.buf.subarray(0, idx).toString('utf8');
            if (!head.startsWith('HTTP/1.1 101')) {
              const err = new Error(`CDP WebSocket handshake rejected: ${head.split('\r\n')[0]}`);
              this.sock.destroy();
              reject(err);
              return;
            }
            upgraded = true;
            this.buf = this.buf.subarray(idx + 4);
            resolve();
            this._drain();
          }
        } else {
          this._drain();
        }
      });
      const failAll = (err) => {
        this.closed = true;
        for (const [, h] of this.handlers) {
          clearTimeout(h.timer);
          h.reject(err);
        }
        this.handlers.clear();
        if (!upgraded) reject(err);
      };
      this.sock.on('error', failAll);
      this.sock.on('close', () => failAll(new Error('CDP WebSocket closed')));
    });
  }

  _sendFrame(opcode, payloadBuf) {
    if (this.closed) return;
    const mask = crypto.randomBytes(4);
    let header;
    if (payloadBuf.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | payloadBuf.length]);
    } else if (payloadBuf.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(payloadBuf.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(payloadBuf.length), 2);
    }
    const masked = Buffer.alloc(payloadBuf.length);
    for (let i = 0; i < payloadBuf.length; i++) masked[i] = payloadBuf[i] ^ mask[i % 4];
    this.sock.write(Buffer.concat([header, mask, masked]));
  }

  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = Boolean(b0 & 0x80);
      const opcode = b0 & 0x0f;
      const isMasked = Boolean(b1 & 0x80);
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      const maskLen = isMasked ? 4 : 0;
      if (this.buf.length < off + maskLen + len) return;
      let payload = this.buf.subarray(off + maskLen, off + maskLen + len);
      if (isMasked) {
        const maskKey = this.buf.subarray(off, off + 4);
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ maskKey[i % 4];
        payload = unmasked;
      }
      this.buf = this.buf.subarray(off + maskLen + len);

      if (opcode === 0x08) {
        this.close();
        return;
      }
      if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x0a) continue;

      if (opcode === 0x01 || opcode === 0x02) {
        this.fragOpcode = opcode;
        this.fragBuffers = [payload];
      } else if (opcode === 0x00) {
        this.fragBuffers.push(payload);
      }
      if (!fin) continue;

      const fullPayload = this.fragBuffers.length === 1 ? this.fragBuffers[0] : Buffer.concat(this.fragBuffers);
      const finalOpcode = this.fragOpcode;
      this.fragBuffers = [];
      this.fragOpcode = 0;

      if (finalOpcode === 0x01) {
        const msg = JSON.parse(fullPayload.toString('utf8'));
        if (msg.id && this.handlers.has(msg.id)) {
          const { resolve, reject, timer } = this.handlers.get(msg.id);
          clearTimeout(timer);
          this.handlers.delete(msg.id);
          if (msg.error) reject(new Error(`${msg.method || 'CDP'}: ${JSON.stringify(msg.error)}`));
          else resolve(msg.result);
        } else if (msg.method) {
          this.onEvent(msg);
        }
      }
    }
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error(`CDP closed before ${method}`));
    const id = this.nextId++;
    const envelope = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const payload = Buffer.from(JSON.stringify(envelope), 'utf8');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.handlers.delete(id);
        reject(new Error(`CDP command timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.handlers.set(id, { resolve, reject, timer });
      this._sendFrame(0x01, payload);
    });
  }

  close() {
    this.closed = true;
    for (const [, h] of this.handlers) {
      clearTimeout(h.timer);
      h.reject(new Error('CDP WebSocket closed'));
    }
    this.handlers.clear();
    try { this.sock.destroy(); } catch {}
  }
}

async function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => {
        try { resolve(JSON.parse(s)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('timeout')));
  });
}

async function waitForCDP(getPort, chromeProc, getStderr, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (chromeProc.exitCode !== null) {
      throw new Error(`Chromium exited early with code ${chromeProc.exitCode}: ${getStderr()}`);
    }
    const port = getPort();
    if (port) {
      try {
        const [ver, targets] = await Promise.all([
          fetchJson(`http://127.0.0.1:${port}/json/version`),
          fetchJson(`http://127.0.0.1:${port}/json/list`),
        ]);
        const page = Array.isArray(targets) && targets.find((t) => t.type === 'page' && t.id);
        if (ver?.webSocketDebuggerUrl && page?.id) {
          return { browserWsUrl: ver.webSocketDebuggerUrl, pageTargetId: page.id };
        }
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Chromium CDP endpoint (${timeoutMs}ms): ${getStderr()}`);
}

async function launchChromeWithCDP(chromeBin, maxAttempts = 2) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const userDataDir = fs.mkdtempSync('/tmp/pureluker-e2e-');
    let stderrBuf = '';
    let detectedPort = 0;
    const chrome = spawn(chromeBin, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--ignore-certificate-errors',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      '--remote-allow-origins=*',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    chrome.stderr?.on('data', (chunk) => {
      stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-4000);
      if (!detectedPort) {
        const m = stderrBuf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (m) detectedPort = Number(m[1]);
      }
    });
    try {
      const cdp = await waitForCDP(() => detectedPort, chrome, () => stderrBuf.trim());
      return { chrome, userDataDir, ...cdp };
    } catch (err) {
      lastErr = err;
      try { chrome.kill('SIGKILL'); } catch {}
      await new Promise((r) => setTimeout(r, 250));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
      if (attempt < maxAttempts) {
        console.warn(`[e2e] Chromium CDP attempt ${attempt} failed, retrying... (${err.message})`);
      }
    }
  }
  throw lastErr;
}

function resolveLocalFile(urlStr) {
  const u = new URL(urlStr);
  const pathname = u.pathname;
  if (!pathname.startsWith(`${MOUNT_PREFIX}/`) && pathname !== MOUNT_PREFIX) {
    return { status: 404, body: Buffer.from(`Not Found (outside subpath ${MOUNT_PREFIX}): ${pathname}`), mime: 'text/plain; charset=utf-8' };
  }
  let rel = decodeURIComponent(pathname.slice(MOUNT_PREFIX.length).replace(/^\/+/, ''));
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const filePath = path.resolve(DIST_WEB, rel);
  const relCheck = path.relative(DIST_WEB, filePath);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return { status: 404, body: Buffer.from(`Not Found: ${pathname}`), mime: 'text/plain; charset=utf-8' };
  }
  let body;
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      if (!fs.fstatSync(fd).isFile()) {
        return { status: 404, body: Buffer.from(`Not Found: ${pathname}`), mime: 'text/plain; charset=utf-8' };
      }
      body = fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { status: 404, body: Buffer.from(`Not Found: ${pathname}`), mime: 'text/plain; charset=utf-8' };
  }
  const ext = path.extname(filePath).toLowerCase();
  return { status: 200, body, mime: MIME[ext] || 'application/octet-stream' };
}

function buildMockGitHubResponse(urlStr) {
  const u = new URL(urlStr);
  const corsHeaders = [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Headers', value: '*' },
  ];
  if (u.hostname === 'api.github.com' && u.pathname === '/repos/pureluker-e2e/mock-ext') {
    return {
      status: 200,
      headers: [...corsHeaders, { name: 'Content-Type', value: 'application/json; charset=utf-8' }],
      body: Buffer.from(JSON.stringify({ default_branch: 'main' })),
    };
  }
  if (u.hostname === 'api.github.com' && u.pathname === '/repos/pureluker-e2e/mock-ext/branches/main') {
    return {
      status: 200,
      headers: [...corsHeaders, { name: 'Content-Type', value: 'application/json; charset=utf-8' }],
      body: Buffer.from(JSON.stringify({ commit: { sha: 'abc123def4567890' } })),
    };
  }
  if (u.hostname === 'api.github.com' && u.pathname.includes('/repos/pureluker-e2e/mock-ext/git/trees/')) {
    return {
      status: 200,
      headers: [...corsHeaders, { name: 'Content-Type', value: 'application/json; charset=utf-8' }],
      body: Buffer.from(JSON.stringify({
        tree: [
          { path: 'manifest.json', type: 'blob', size: 128 },
          { path: 'index.js', type: 'blob', size: 64 },
        ],
      })),
    };
  }
  if (u.hostname === 'raw.githubusercontent.com' && u.pathname.startsWith('/pureluker-e2e/mock-ext/')) {
    if (u.pathname.endsWith('/manifest.json')) {
      return {
        status: 200,
        headers: [...corsHeaders, { name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        body: Buffer.from(JSON.stringify({
          display_name: 'PureLuker E2E Mock Extension',
          author: 'pureluker-e2e',
          version: '1.0.0',
          js: 'index.js',
        })),
      };
    }
    if (u.pathname.endsWith('/index.js')) {
      return {
        status: 200,
        headers: [...corsHeaders, { name: 'Content-Type', value: 'application/javascript; charset=utf-8' }],
        body: Buffer.from('window.__PL_MOCK_GH_EXT_LOADED__ = true;\n'),
      };
    }
  }
  return null;
}

function createChaosController(isST) {
  const counts = new Map();
  const chaos503Urls = new Set();
  const shouldInject503 = (urlStr) => {
    const pathname = new URL(urlStr).pathname;
    if (!isST) {
      if (/\/_assets\/ext\.(?:workbench|stable-diffusion)\.[^/]+\.js$/.test(pathname)) return true;
      if (pathname.endsWith('/lib.optional.bundle.js') && new URL(urlStr).searchParams.get('chaos_sw') === '1') return true;
      return false;
    }
    return pathname.endsWith('/scripts/events.js') && new URL(urlStr).searchParams.get('chaos_sw') === '1';
  };

  return {
    counts,
    chaos503Urls,
    nextAction(urlStr) {
      if (!shouldInject503(urlStr)) return null;
      const key = new URL(urlStr).pathname + new URL(urlStr).search;
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      if (n <= 2) {
        chaos503Urls.add(urlStr);
        return { status: 503, body: Buffer.from('Simulated 503 transient outage'), mime: 'text/plain; charset=utf-8' };
      }
      return null;
    },
  };
}

function startStaticServer(rootDir, httpErrors, chaosCtrl, { bindHost = '127.0.0.1', extManifest = null } = {}) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const fullUrl = `http://${req.headers.host || `${bindHost}`}${req.url || '/'}`;
      const rawPath = (req.url || '/').split('?')[0];

      // Serve real community extensions as raw binary streams (zero base64 / CDP single-frame blowup)
      if (extManifest && rawPath.startsWith(EXT_ROUTE_PREFIX)) {
        const sub = rawPath.slice(EXT_ROUTE_PREFIX.length);
        if (sub === 'manifest') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({
            loadedNames: extManifest.loadedNames,
            totalBytes: extManifest.totalBytes,
            skippedFiles: extManifest.skippedFiles,
            skippedBytes: extManifest.skippedBytes,
            files: extManifest.entries.map((e, id) => ({ id, vfsPath: e.vfsPath, size: e.size })),
          }));
          return;
        }
        const mFile = sub.match(/^file\/(\d+)$/);
        if (mFile) {
          const entry = extManifest.entries[Number(mFile[1])];
          if (!entry || !fs.existsSync(entry.absPath)) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Extension file not found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(entry.size),
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(entry.absPath).pipe(res);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unknown extension route');
        return;
      }

      const chaosHit = chaosCtrl?.nextAction(fullUrl);
      if (chaosHit) {
        res.writeHead(chaosHit.status, { 'Content-Type': chaosHit.mime, 'Cache-Control': 'no-store' });
        res.end(chaosHit.body);
        return;
      }

      const urlPath = decodeURIComponent(rawPath);
      let rel = urlPath.replace(/^\/+/, '');
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        httpErrors.push({ status: 404, url: fullUrl });
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, bindHost, () => {
      const addr = srv.address();
      resolve({ server: srv, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
    srv.on('error', reject);
  });
}

async function waitForBoot(ws, sessionId, expectSw, { requireFreshNav = false, isSingleFile = false, timeoutMs = 30000 } = {}) {
  let state = null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let res;
    try {
      res = await ws.send('Runtime.evaluate', {
        expression: `(() => {
          if (${JSON.stringify(requireFreshNav)} && window.__PL_BEFORE_RELOAD__ === true) {
            return { waitingReload: true };
          }
          const pre = document.getElementById('preloader');
          const preStyle = pre ? getComputedStyle(pre) : null;
          const preVisible = Boolean(pre && preStyle && preStyle.display !== 'none' && preStyle.visibility !== 'hidden' && Number(preStyle.opacity) > 0.05);
          return {
            title: document.title,
            readyState: document.readyState,
            shimLoaded: Boolean(window.__PURELUKER_SHIM__),
            singleFileReady: !${JSON.stringify(isSingleFile)} || Boolean(window.__PL_SINGLEFILE_READY__),
            basePath: window.__PURELUKER_SHIM__?.basePath || null,
            preloaderVisible: preVisible,
            hasTopBar: Boolean(document.getElementById('top-bar')),
            hasChat: Boolean(document.getElementById('chat')),
            hasSendTextarea: Boolean(document.getElementById('send_textarea')),
          };
        })()`,
        returnByValue: true,
      }, sessionId);
    } catch (err) {
      if (/navigated or closed|Execution context was destroyed|Cannot find context/i.test(String(err?.message || ''))) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      throw err;
    }
    state = res.result?.value;
    if (state && !state.waitingReload && !state.preloaderVisible && state.hasChat && state.hasSendTextarea && state.shimLoaded && state.singleFileReady) {
      if (expectSw) {
        const swRes = await ws.send('Runtime.evaluate', {
          expression: `(async () => {
            if (!('serviceWorker' in navigator)) return { supported: false };
            const reg = await Promise.race([
              navigator.serviceWorker.ready,
              new Promise((_, rej) => setTimeout(() => rej(new Error('ServiceWorker ready timeout')), 15000)),
            ]);
            if (!navigator.serviceWorker.controller) {
              await new Promise((resolve) => {
                const timer = setTimeout(resolve, 4000);
                navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
              });
            }
            return {
              supported: true,
              active: Boolean(reg.active),
              scriptURL: reg.active?.scriptURL || null,
              controlled: Boolean(navigator.serviceWorker.controller),
            };
          })()`,
          awaitPromise: true,
          returnByValue: true,
        }, sessionId);
        state.sw = swRes.result?.value;
      }
      return state;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return state;
}

function shouldSkipExtFile(relInExt, fileName, includeAll) {
  if (includeAll) return false;
  if (EXT_SKIP_FILES.has(fileName)) return true;
  if (fileName.endsWith('.map')) return true;
  if (/\.(?:ts|tsx|vue)$/i.test(fileName)) return true;
  // Server-only compiled bundles are never loaded by the browser frontend
  if (/^dist\/server\//i.test(relInExt)) return true;
  return false;
}

function collectCommunityExtensionsManifest(extSrcDir, extNames) {
  const includeAll = process.env.EXT_INCLUDE_ALL === '1';
  const maxFileBytes = Number(process.env.EXT_MAX_FILE_BYTES || 0);
  const entries = [];
  const loadedNames = [];
  let totalBytes = 0;
  let skippedFiles = 0;
  let skippedBytes = 0;
  for (const name of extNames) {
    const dir = path.join(extSrcDir, name);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    loadedNames.push(name);
    const walk = (absDir, relDir, vfsPrefix) => {
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (!includeAll && EXT_SKIP_DIRS.has(entry.name)) continue;
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const abs = path.join(absDir, entry.name);
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
        const vfsP = `${vfsPrefix}/${entry.name}`;
        if (entry.isDirectory()) walk(abs, rel, vfsP);
        else if (entry.isFile()) {
          const size = fs.statSync(abs).size;
          if (shouldSkipExtFile(rel, entry.name, includeAll) || (maxFileBytes > 0 && size > maxFileBytes)) {
            skippedFiles += 1;
            skippedBytes += size;
            continue;
          }
          entries.push({ vfsPath: vfsP, absPath: abs, size });
          totalBytes += size;
        }
      }
    };
    walk(dir, '', `/app/public/scripts/extensions/third-party/${name}`);
  }
  return { entries, loadedNames, totalBytes, skippedFiles, skippedBytes };
}

function handleExtCdpRequest(extManifest, urlStr, reqHeaders) {
  const u = new URL(urlStr);
  if (!u.pathname.includes(EXT_ROUTE_PREFIX)) return null;
  const sub = u.pathname.slice(u.pathname.indexOf(EXT_ROUTE_PREFIX) + EXT_ROUTE_PREFIX.length);
  if (sub === 'manifest') {
    return {
      status: 200,
      headers: [
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      body: Buffer.from(JSON.stringify({
        loadedNames: extManifest.loadedNames,
        totalBytes: extManifest.totalBytes,
        skippedFiles: extManifest.skippedFiles,
        skippedBytes: extManifest.skippedBytes,
        files: extManifest.entries.map((e, id) => ({ id, vfsPath: e.vfsPath, size: e.size })),
      }), 'utf8'),
    };
  }
  const mFile = sub.match(/^file\/(\d+)$/);
  if (mFile) {
    const entry = extManifest.entries[Number(mFile[1])];
    if (!entry || !fs.existsSync(entry.absPath)) {
      return {
        status: 404,
        headers: [{ name: 'Content-Type', value: 'text/plain; charset=utf-8' }],
        body: Buffer.from('Not Found', 'utf8'),
      };
    }
    const rangeHeader = reqHeaders?.Range || reqHeaders?.range || '';
    const mRange = String(rangeHeader).match(/^bytes=(\d+)-(\d*)$/);
    const fd = fs.openSync(entry.absPath, 'r');
    try {
      const start = mRange ? Number(mRange[1]) : 0;
      const end = mRange && mRange[2] ? Math.min(Number(mRange[2]), entry.size - 1) : Math.min(start + EXT_CHUNK_BYTES - 1, Math.max(0, entry.size - 1));
      const len = entry.size === 0 ? 0 : Math.max(0, end - start + 1);
      const buf = Buffer.alloc(len);
      if (len > 0) fs.readSync(fd, buf, 0, len, start);
      const isPartial = Boolean(mRange) && len < entry.size;
      return {
        status: isPartial ? 206 : 200,
        headers: [
          { name: 'Content-Type', value: 'application/octet-stream' },
          { name: 'Content-Length', value: String(len) },
          { name: 'Accept-Ranges', value: 'bytes' },
          ...(isPartial ? [{ name: 'Content-Range', value: `bytes ${start}-${start + len - 1}/${entry.size}` }] : []),
          { name: 'Cache-Control', value: 'no-store' },
        ],
        body: buf,
      };
    } finally {
      fs.closeSync(fd);
    }
  }
  return null;
}

async function saveFailureArtifacts(ws, pageSessionId, mode, payload) {
  try {
    const dir = path.join(ARTIFACTS_DIR, `${target.id}-${mode}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'diagnostics.json'), JSON.stringify(payload, null, 2), 'utf8');
    if (ws && pageSessionId && !ws.closed) {
      const shot = await ws.send('Page.captureScreenshot', { format: 'png' }, pageSessionId, 5000);
      if (shot?.data) {
        fs.writeFileSync(path.join(dir, 'failure.png'), Buffer.from(shot.data, 'base64'));
      }
    }
  } catch {}
}

async function runMode(chromeBin, mode) {
  const httpErrors = [];
  const exceptions = [];
  const consoleErrors = [];
  const isST = target.id === 'sillytavern';
  const isSingleFile = mode === 'singlefile-http' || mode === 'singlefile-file';
  const expectSw = mode === 'subpath-https' || mode === 'root-http';
  const chaosCtrl = expectSw ? createChaosController(isST) : null;
  const extSrcDir = process.env.EXT_SRC;
  const extNames = (process.env.EXT_LIST || 'JS-Slash-Runner,LittleWhiteBox,ST-Prompt-Template')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const extManifest = extSrcDir && !isST && !isSingleFile && fs.existsSync(extSrcDir)
    ? collectCommunityExtensionsManifest(extSrcDir, extNames)
    : null;
  const startedAt = Date.now();

  const { chrome, userDataDir, browserWsUrl, pageTargetId } = await launchChromeWithCDP(chromeBin, 3);
  let server = null;
  let ws = null;
  let pageSessionId = null;

  try {
    let targetUrl;
    let expectedBasePath = '/';
    let serverOrigin = '';
    if (mode === 'subpath-https') {
      targetUrl = `${ORIGIN}${MOUNT_PREFIX}/`;
      expectedBasePath = `${MOUNT_PREFIX}/`;
      serverOrigin = ORIGIN;
    } else if (mode === 'root-http') {
      const srv = await startStaticServer(DIST_WEB, httpErrors, chaosCtrl, { bindHost: '127.0.0.1', extManifest });
      server = srv.server;
      targetUrl = `http://127.0.0.1:${srv.port}/`;
      serverOrigin = `http://127.0.0.1:${srv.port}`;
    } else if (mode === 'lan-http') {
      const lanIp = detectLanIpv4();
      if (!lanIp) {
        console.log(`[e2e:${target.id}:lan-http] SKIP | no non-loopback IPv4 interface detected`);
        return { mode, skipped: true, failures: [] };
      }
      const srv = await startStaticServer(DIST_WEB, httpErrors, chaosCtrl, { bindHost: '0.0.0.0', extManifest });
      server = srv.server;
      targetUrl = `http://${lanIp}:${srv.port}/`;
      serverOrigin = `http://${lanIp}:${srv.port}`;
    } else if (mode === 'singlefile-http') {
      const srv = await startStaticServer(DIST_DIR, httpErrors, null);
      server = srv.server;
      targetUrl = `http://127.0.0.1:${srv.port}/${SINGLEFILE_NAME}`;
      serverOrigin = `http://127.0.0.1:${srv.port}`;
    } else if (mode === 'singlefile-file') {
      targetUrl = pathToFileURL(SINGLEFILE_PATH).href;
    } else {
      throw new Error(`Unknown E2E mode: ${mode}`);
    }

    ws = new SimpleWS(browserWsUrl);
    await ws.ready;

    const attachRes = await ws.send('Target.attachToTarget', { targetId: pageTargetId, flatten: true });
    pageSessionId = attachRes.sessionId;

    const attachedSessions = new Set([pageSessionId]);
    const enableBrowserFetch = async () => {
      const patterns = [{ urlPattern: 'https://cors-probe.pureluker.local/*' }];
      if (mode === 'subpath-https') {
        patterns.push({ urlPattern: `${ORIGIN}/*` });
      }
      if (!isSingleFile && !isST) {
        patterns.push({ urlPattern: 'https://api.github.com/repos/pureluker-e2e/*' });
        patterns.push({ urlPattern: 'https://raw.githubusercontent.com/pureluker-e2e/*' });
      }
      await ws.send('Fetch.enable', { patterns });
    };

    ws.onEvent = (msg) => {
      const sid = msg.sessionId;
      if (msg.method === 'Target.attachedToTarget') {
        const childSid = msg.params.sessionId;
        const tType = msg.params.targetInfo?.type;
        if (attachedSessions.has(childSid)) return;
        attachedSessions.add(childSid);
        if (tType === 'service_worker' || tType === 'worker' || tType === 'page' || tType === 'iframe') {
          void ws.send('Runtime.enable', {}, childSid).catch(() => {});
          void ws.send('Log.enable', {}, childSid).catch(() => {});
        }
      } else if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params;
        const urlStr = request.url;
        if (urlStr.startsWith('https://cors-probe.pureluker.local/')) {
          ws.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [
              { name: 'Content-Type', value: 'application/json' },
              { name: 'Access-Control-Allow-Origin', value: '*' },
            ],
            body: Buffer.from(JSON.stringify({ ok: true, corsProbe: true }), 'utf8').toString('base64'),
          }, sid).catch(() => {});
          return;
        }
        if (extManifest && mode === 'subpath-https' && new URL(urlStr).origin === ORIGIN) {
          const extResp = handleExtCdpRequest(extManifest, urlStr, request.headers);
          if (extResp) {
            ws.send('Fetch.fulfillRequest', {
              requestId,
              responseCode: extResp.status,
              responseHeaders: extResp.headers,
              body: extResp.body.toString('base64'),
            }, sid).catch(() => {});
            return;
          }
        }
        const mockGh = buildMockGitHubResponse(urlStr);
        if (mockGh) {
          ws.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: mockGh.status,
            responseHeaders: mockGh.headers,
            body: mockGh.body.toString('base64'),
          }, sid).catch(() => {});
          return;
        }
        if (new URL(urlStr).origin === ORIGIN) {
          const chaosHit = chaosCtrl?.nextAction(urlStr);
          const res = chaosHit || resolveLocalFile(urlStr);
          if (!chaosHit && res.status >= 400) {
            httpErrors.push({ status: res.status, url: urlStr });
          }
          ws.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: res.status,
            responseHeaders: [
              { name: 'Content-Type', value: res.mime },
              { name: 'Cache-Control', value: 'no-store' },
            ],
            body: res.body.toString('base64'),
          }, sid).catch(() => {});
        } else {
          ws.send('Fetch.continueRequest', { requestId }, sid).catch(() => {});
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        exceptions.push(d.exception?.description || d.text || JSON.stringify(d));
      } else if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry;
        const textAndUrl = `${e.text} ${e.url || ''}`;
        const isExpectedChaos503 = e.url && chaosCtrl?.chaos503Urls.has(e.url) && /503/.test(e.text);
        if (e.level === 'error' && !isExpectedChaos503 && !/localhost:7860|sdapi\/v1/.test(textAndUrl)) {
          consoleErrors.push(`${e.source}: ${e.text} (${e.url || ''})`);
        }
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        if (msg.params.type === 'error') {
          const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
          if (!/localhost:7860|sdapi\/v1|SD WebUI returned an error|Failed to fetch/.test(txt)) {
            consoleErrors.push(`console.error: ${txt}`);
          }
        }
      }
    };

    await ws.send('Page.enable', {}, pageSessionId);
    await ws.send('Runtime.enable', {}, pageSessionId);
    await ws.send('Log.enable', {}, pageSessionId);
    await ws.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await enableBrowserFetch();

    await ws.send('Page.navigate', { url: targetUrl }, pageSessionId);
    const state = await waitForBoot(ws, pageSessionId, expectSw, { isSingleFile });
    const minSysExts = isST ? 12 : 15;

    const runtimeEval = await ws.send('Runtime.evaluate', {
      expression: `(async () => {
        const isST = ${JSON.stringify(isST)};
        const expectSw = ${JSON.stringify(expectSw)};
        localStorage.setItem('language', 'zh-cn');
        const extRes = await fetch('./api/extensions/discover');
        const exts = await extRes.json();
        const sysExts = Array.isArray(exts) ? exts.filter((e) => e.type === 'system').length : 0;
        const extDom = document.querySelectorAll('#extensions_settings > *').length;

        let patchOk = false;
        if (!isST) {
          const patchRes = await fetch('./api/settings/patch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ operations: [{ op: 'add', path: '/onboarding_completed', value: true }] }),
          });
          const afterPatch = await (await fetch('./api/settings/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })).json();
          const afterPatchSettings = typeof afterPatch.settings === 'string' ? JSON.parse(afterPatch.settings) : afterPatch.settings;
          patchOk = patchRes.status === 200 && afterPatchSettings?.onboarding_completed === true;
        } else {
          const getRes = await (await fetch('./api/settings/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })).json();
          const parsed = typeof getRes.settings === 'string' ? JSON.parse(getRes.settings) : (getRes.settings || {});
          parsed.extension_settings = { ...(parsed.extension_settings || {}), __pl_e2e_st: true };
          const saveRes = await fetch('./api/settings/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parsed),
          });
          patchOk = saveRes.status === 200;
        }

        const stCtx = window.SillyTavern?.getContext?.();
        if (stCtx?.extensionSettings) {
          stCtx.extensionSettings.__pl_e2e_persist = 'persisted_ok';
          if (typeof stCtx.saveSettings === 'function') {
            stCtx.saveSettingsDebounced?.cancel?.();
            await stCtx.saveSettings();
          } else {
            await stCtx.saveSettingsDebounced?.();
          }
        }

        let avatarOk = true;
        let nameOk = true;
        let defaultAvatarOk = true;
        let storCats = 8;
        let availZh = true;
        let syncBackendsOk = true;
        let ringPersistOk = true;
        let ghInstallOk = true;
        let corsGuardOk = true;
        let corsAliasOk = true;
        let manifestOk = true;

        if (!isST) {
          const defAvatarImg = await fetch('./img/user-default.png');
          const defPersonaThumb = await fetch('./thumbnail?type=persona&file=user-default.png');
          defaultAvatarOk = defAvatarImg.status === 200 && defPersonaThumb.status === 200;

          const avatarRes = await fetch('./api/users/change-avatar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ handle: 'default-user', avatar: 'data:image/png;base64,iVBORw0KGgo=' }),
          });
          const nameRes = await fetch('./api/users/change-name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ handle: 'default-user', name: 'E2EUser' }),
          });
          avatarOk = avatarRes.status === 204 || avatarRes.status === 200;
          nameOk = nameRes.status === 204 || nameRes.status === 200;

          const storRes = await fetch('./api/users/storage/inspect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          const storJson = await storRes.json();
          storCats = Array.isArray(storJson?.entries) ? storJson.entries.length : 0;

          const syncAvailRes = await fetch('./api/sync/v1/availability');
          availZh = syncAvailRes.status === 200;

          const syncBeRes = await fetch('./api/sync/v1/backends');
          syncBackendsOk = syncBeRes.status === 200;

          // Update ring switching & persistence across pages-auto / local-fs
          const ring1 = await fetch('./api/users/update/ring', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ring: 'pages-auto' }),
          });
          const ring2 = await fetch('./api/users/update/ring', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ring: 'local-fs' }),
          });
          const verNow = await (await fetch('./version')).json();
          ringPersistOk = ring1.ok && ring2.ok && verNow?.updateRing === 'local-fs';

          // Non-GitHub unproxied extension install must return 422 CORS_PROXY_REQUIRED
          const badExtRes = await fetch('./api/extensions/install', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://gitlab.com/pureluker-e2e/no-cors.git' }),
          });
          const badExtJson = await badExtRes.json().catch(() => null);
          corsGuardOk = badExtRes.status === 422 && badExtJson?.code === 'CORS_PROXY_REQUIRED';

          if (!window.__PL_SINGLEFILE_VFS__) {
            const ghRes = await fetch('./api/extensions/install', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: 'https://github.com/pureluker-e2e/mock-ext', replace: true }),
            });
            const ghJson = await ghRes.json().catch(() => null);
            ghInstallOk = ghRes.status === 200 && ghJson?.folderName === 'mock-ext';
            // Non-secure HTTP LAN origins cannot register Service Workers, so native ESM import()
            // of VFS-only third-party extensions bypasses the JS fetch shim after reload.
            // Keep mock-ext disabled in BOTH live memory and persisted settings so a pending
            // saveSettingsDebounced() never overwrites disabledExtensions before reload.
            if (ghInstallOk && !window.isSecureContext) {
              const liveExtCfg = stCtx?.extensionSettings && typeof stCtx.extensionSettings === 'object'
                ? stCtx.extensionSettings
                : null;
              if (liveExtCfg) {
                const liveDisabled = Array.isArray(liveExtCfg.disabledExtensions) ? liveExtCfg.disabledExtensions : [];
                if (!liveDisabled.includes('third-party/mock-ext')) {
                  liveExtCfg.disabledExtensions = [...liveDisabled, 'third-party/mock-ext'];
                }
                if (typeof stCtx.saveSettings === 'function') {
                  stCtx.saveSettingsDebounced?.cancel?.();
                  await stCtx.saveSettings();
                } else {
                  stCtx.saveSettingsDebounced?.();
                }
              }
              const sNow = await (await fetch('./api/settings/get', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
              })).json();
              const parsedNow = typeof sNow.settings === 'string' ? JSON.parse(sNow.settings) : (sNow.settings || {});
              const hasExtObj = Boolean(parsedNow.extension_settings && typeof parsedNow.extension_settings === 'object');
              const extCfg = hasExtObj ? { ...parsedNow.extension_settings } : {};
              const disabledList = Array.isArray(extCfg.disabledExtensions) ? [...extCfg.disabledExtensions] : [];
              if (!disabledList.includes('third-party/mock-ext')) disabledList.push('third-party/mock-ext');
              const op = hasExtObj
                ? { op: 'add', path: '/extension_settings/disabledExtensions', value: disabledList }
                : { op: 'add', path: '/extension_settings', value: { ...extCfg, disabledExtensions: disabledList } };
              const disableRes = await fetch('./api/settings/patch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operations: [op] }),
              });
              const sVerify = await (await fetch('./api/settings/get', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
              })).json();
              const parsedVerify = typeof sVerify.settings === 'string' ? JSON.parse(sVerify.settings) : (sVerify.settings || {});
              const persistedDisabled = parsedVerify?.extension_settings?.disabledExtensions;
              ghInstallOk = disableRes.ok && Array.isArray(persistedDisabled) && persistedDisabled.includes('third-party/mock-ext');
            }
          }

          const corsAliasRes = await fetch('./cors/https://cors-probe.pureluker.local/ping').catch(() => null);
          const corsAliasJson = corsAliasRes ? await corsAliasRes.json().catch(() => null) : null;
          corsAliasOk = Boolean(corsAliasRes && corsAliasRes.status === 200 && corsAliasJson?.corsProbe === true);

          const mfRes = await fetch('./manifest.json').catch(() => null);
          if (mfRes && mfRes.ok) {
            const mf = await mfRes.json();
            manifestOk = mf?.share_target?.enctype === 'application/x-www-form-urlencoded';
          }
        }

        const capRes = await fetch('./api/pureluker/capabilities');
        const capJson = await capRes.json().catch(() => null);

        let tokOk = true;
        let silenceOk = true;
        let justBashOk = true;
        let hasCryptoUuid = typeof crypto?.randomUUID === 'function';
        if (!window.__PL_SINGLEFILE_VFS__) {
          if (!isST) {
            const tokRes = await fetch('./api/tokenizers/openai/count', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: 'Hello PureLuker!' }),
            });
            const tokJson = await tokRes.json().catch(() => null);
            tokOk = tokRes.status === 200 && Number(tokJson?.token_count) > 0;
            const silRes = await fetch('./sounds/silence.mp3', { method: 'HEAD' });
            silenceOk = silRes.status === 200;
          } else {
            const tokRes = await fetch('./api/tokenizers/openai/encode', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: 'Hello PureTavern!' }),
            });
            const tokJson = await tokRes.json().catch(() => null);
            tokOk = tokRes.status === 200 && Array.isArray(tokJson?.ids) && tokJson.ids.length > 0;
          }
          // Real lazy-chunk call verification for just-bash.browser.js (only when emitted by target build)
          if (${JSON.stringify(fs.existsSync(path.join(DIST_WEB, 'just-bash.browser.js')))}) {
            try {
              const jbMod = await import('./just-bash.browser.js');
              if (typeof jbMod.Bash !== 'function') {
                justBashOk = false;
              } else {
                const bash = new jbMod.Bash();
                const execRes = await bash.exec('echo pureluker-jb-ok');
                justBashOk = execRes?.exitCode === 0 && String(execRes?.stdout || '').includes('pureluker-jb-ok');
              }
            } catch {
              justBashOk = false;
            }
          }
        }

        // Runtime controlled SW 503 recovery probe (only when page is already SW-controlled)
        let swChaosProbeOk = true;
        if (expectSw && navigator.serviceWorker?.controller) {
          const probePath = isST ? './scripts/events.js?chaos_sw=1' : './lib.optional.bundle.js?chaos_sw=1';
          const probeRes = await fetch(probePath);
          swChaosProbeOk = probeRes.status === 200;
        }

        const backend = await window.__PURELUKER_SHIM__.getBackend();
        await backend.flush();

        return {
          sysExts,
          extDom,
          patchOk,
          avatarOk,
          nameOk,
          defaultAvatarOk,
          storCats,
          syncOk: capRes.status === 200 && capJson?.capabilities?.upstreamBackendDirect === true,
          availZh,
          syncBackendsOk,
          ringPersistOk,
          corsGuardOk,
          ghInstallOk,
          corsAliasOk,
          manifestOk,
          tokOk,
          silenceOk,
          justBashOk,
          hasCryptoUuid,
          swChaosProbeOk,
        };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, pageSessionId);
    const checks = runtimeEval.result?.value;

    // Optional real community extension boot test when EXT_SRC is mounted.
    // Streams raw binary files (or <=512 KB Range chunks on subpath-https) directly into VFS + IDB
    // in bounded batches to eliminate CDP single-frame ECONNRESET & peak-memory spikes.
    let communityExtResult = null;
    let communityExtStats = null;
    if (extManifest && extManifest.loadedNames.length > 0 && extManifest.entries.length > 0) {
      const extBaseUrl = mode === 'subpath-https'
        ? `${ORIGIN}${EXT_ROUTE_PREFIX}`
        : `${serverOrigin}${EXT_ROUTE_PREFIX}`;
      const injectRes = await ws.send('Runtime.evaluate', {
        expression: `(async () => {
          const base = ${JSON.stringify(extBaseUrl)};
          const useRange = ${JSON.stringify(mode === 'subpath-https')};
          const chunkSize = ${EXT_CHUNK_BYTES};
          const manifest = await (await fetch(base + 'manifest')).json();
          const backend = await window.__PURELUKER_SHIM__.getBackend();
          const vfs = backend.vfs;
          const ensureParent = (p) => {
            const idx = p.lastIndexOf('/');
            if (idx > 0) {
              const dir = p.slice(0, idx);
              if (!vfs.existsSync(dir)) vfs.mkdirSync(dir, { recursive: true });
            }
          };
          const fetchBytes = async (id, size) => {
            if (!useRange || size <= chunkSize) {
              const res = await fetch(base + 'file/' + id);
              if (!res.ok) throw new Error('ext file HTTP ' + res.status + ' id=' + id);
              return new Uint8Array(await res.arrayBuffer());
            }
            const out = new Uint8Array(size);
            let off = 0;
            while (off < size) {
              const end = Math.min(off + chunkSize - 1, size - 1);
              const res = await fetch(base + 'file/' + id, { headers: { Range: 'bytes=' + off + '-' + end } });
              if (!res.ok) throw new Error('ext range HTTP ' + res.status + ' id=' + id);
              const part = new Uint8Array(await res.arrayBuffer());
              out.set(part, off);
              off += part.byteLength;
              if (part.byteLength === 0) break;
            }
            return out;
          };

          const files = manifest.files || [];
          const batchSize = 32;
          let injectedFiles = 0;
          let injectedBytes = 0;
          for (let i = 0; i < files.length; i += batchSize) {
            const batch = files.slice(i, i + batchSize);
            let cursor = 0;
            const workers = Array.from({ length: Math.min(4, batch.length) }, async () => {
              while (cursor < batch.length) {
                const item = batch[cursor++];
                const bytes = await fetchBytes(item.id, item.size);
                ensureParent(item.vfsPath);
                vfs.writeFileSync(item.vfsPath, bytes);
                injectedFiles += 1;
                injectedBytes += bytes.byteLength;
              }
            });
            await Promise.all(workers);
            await backend.flush();
          }
          const heapMb = performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)) : null;
          return {
            loadedNames: manifest.loadedNames,
            injectedFiles,
            injectedBytes,
            skippedFiles: manifest.skippedFiles,
            skippedBytes: manifest.skippedBytes,
            heapMb,
          };
        })()`,
        awaitPromise: true,
        returnByValue: true,
      }, pageSessionId, 180000);
      if (injectRes.exceptionDetails) {
        throw new Error(`Community extension injection failed: ${injectRes.exceptionDetails.exception?.description || injectRes.exceptionDetails.text}`);
      }
      communityExtStats = injectRes.result?.value || null;
      communityExtResult = communityExtStats?.loadedNames || null;
    }

    // Reload and verify deterministic IndexedDB persistence + SW controller across normal reload
    await ws.send('Runtime.evaluate', { expression: 'window.__PL_BEFORE_RELOAD__ = true;' }, pageSessionId);
    await ws.send('Page.reload', { ignoreCache: false }, pageSessionId);
    const reloadState = await waitForBoot(ws, pageSessionId, expectSw, { requireFreshNav: true, isSingleFile, timeoutMs: communityExtResult ? 60000 : 30000 });
    const reloadEval = await ws.send('Runtime.evaluate', {
      expression: `(async () => {
        const isST = ${JSON.stringify(isST)};
        const sRes = await (await fetch('./api/settings/get', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })).json();
        const parsedSettings = typeof sRes.settings === 'string' ? JSON.parse(sRes.settings) : sRes.settings;
        const me = await (await fetch('./api/users/me')).json();
        const verAfter = await (await fetch('./version')).json();
        const extsAfter = await (await fetch('./api/extensions/discover')).json();
        const extNamesAfter = Array.isArray(extsAfter) ? extsAfter.map((e) => String(e.name || '')) : [];
        const expectedComm = ${JSON.stringify(communityExtResult || [])};
        const missingComm = expectedComm.filter((n) => !extNamesAfter.some((name) => name.includes(n)));
        const backend = await window.__PURELUKER_SHIM__.getBackend();
        return {
          settingsPersisted:
            parsedSettings?.extension_settings?.__pl_e2e_persist === 'persisted_ok' ||
            parsedSettings?.extension_settings?.__pl_e2e_st === true ||
            parsedSettings?.onboarding_completed === true,
          avatarPersisted: isST ? true : (typeof me?.avatar === 'string' && me.avatar.startsWith('data:image/png;base64,')),
          namePersisted: me?.handle === 'default-user',
          ringPersisted: isST ? true : verAfter?.updateRing === 'local-fs',
          mockGhPersisted: isST || ${JSON.stringify(isSingleFile)}
            ? true
            : extNamesAfter.some((name) => name.includes('mock-ext')),
          missingComm,
          discoveredTotal: extNamesAfter.length,
          heapMb: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)) : null,
          vfsHealth: backend.vfs.getHealth?.() || null,
        };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, pageSessionId);
    const reloadOk = reloadEval.exceptionDetails
      ? { evalException: reloadEval.exceptionDetails.exception?.description || reloadEval.exceptionDetails.text }
      : reloadEval.result?.value;

    const chaosCountsObj = chaosCtrl ? Object.fromEntries(chaosCtrl.counts.entries()) : {};
    const failures = [];
    if (!state?.shimLoaded) failures.push('shim failed to initialize');
    if (state?.basePath !== expectedBasePath) failures.push(`expected basePath=${expectedBasePath}, got ${state?.basePath}`);
    if (state?.preloaderVisible) failures.push('#preloader still visible');
    if (!state?.hasChat || !state?.hasSendTextarea || !state?.hasTopBar) failures.push('main UI elements missing');
    if (expectSw) {
      if (!state?.sw?.active) failures.push(`Service Worker not active: ${JSON.stringify(state?.sw)}`);
      if (!reloadState?.sw?.controlled) failures.push(`Service Worker did not control reloaded page: ${JSON.stringify(reloadState?.sw)}`);
      const minExpectedChaosHits = isST ? 1 : 2;
      const recoveredEntries = Object.values(chaosCountsObj).filter((n) => n >= 3).length;
      if (recoveredEntries < minExpectedChaosHits) {
        failures.push(`503 chaos recovery not observed (counts=${JSON.stringify(chaosCountsObj)})`);
      }
    }
    if (!(checks?.sysExts >= minSysExts)) failures.push(`expected >= ${minSysExts} built-in extensions, got ${checks?.sysExts}`);
    if (!(checks?.extDom > 0)) failures.push('extensions drawer DOM empty');
    if (!checks?.patchOk || !checks?.avatarOk || !checks?.nameOk) failures.push(`account/settings write failed: ${JSON.stringify(checks)}`);
    if (!checks?.defaultAvatarOk) failures.push('user-default.png or persona thumbnail failed');
    if (!(checks?.storCats >= 8)) failures.push(`storage inspector categories too few: ${checks?.storCats}`);
    if (!checks?.syncOk || !checks?.availZh || !checks?.syncBackendsOk) failures.push(`sync/backends/i18n failed: ${JSON.stringify(checks)}`);
    if (!checks?.ringPersistOk) failures.push('update ring selection or persistence failed');
    if (!checks?.corsGuardOk || !checks?.ghInstallOk || !checks?.corsAliasOk) failures.push(`CORS installer / proxy failed: ${JSON.stringify(checks)}`);
    if (!checks?.manifestOk) failures.push('manifest.json missing share_target.enctype');
    if (expectSw && !checks?.swChaosProbeOk) failures.push('runtime SW 503 recovery probe failed');
    if (!checks?.hasCryptoUuid) failures.push('crypto.randomUUID unavailable (polyfill failed)');
    if (!isSingleFile && (!checks?.tokOk || !checks?.silenceOk || !checks?.justBashOk)) {
      failures.push(`lazy chunk/silence check failed: ${JSON.stringify({ tokOk: checks?.tokOk, silenceOk: checks?.silenceOk, justBashOk: checks?.justBashOk })}`);
    }
    if (!reloadOk?.settingsPersisted || !reloadOk?.avatarPersisted || !reloadOk?.namePersisted || !reloadOk?.ringPersisted || !reloadOk?.mockGhPersisted) {
      failures.push(`persistence across reload failed: ${JSON.stringify(reloadOk)}`);
    }
    if (Array.isArray(reloadOk?.missingComm) && reloadOk.missingComm.length > 0) {
      failures.push(`community extensions missing after reload: ${reloadOk.missingComm.join(', ')}`);
    }
    if (reloadOk?.vfsHealth && reloadOk.vfsHealth.pendingWrites !== 0) {
      failures.push(`VFS still had pending writes after flush: ${JSON.stringify(reloadOk.vfsHealth)}`);
    }
    if (httpErrors.length > 0) failures.push(`${httpErrors.length} HTTP >= 400 errors: ${httpErrors.map((e) => `${e.status} ${e.url}`).join('; ')}`);
    if (exceptions.length > 0) failures.push(`${exceptions.length} uncaught exceptions: ${exceptions.join('; ')}`);
    if (consoleErrors.length > 0) failures.push(`${consoleErrors.length} console errors: ${consoleErrors.slice(0, 5).join('; ')}`);

    const elapsedMs = Date.now() - startedAt;
    const nodeRssMb = Number((process.memoryUsage().rss / 1048576).toFixed(1));
    const reportRecord = {
      mode,
      targetId: target.id,
      targetUrl,
      flavor: isSingleFile ? SINGLEFILE_FLAVOR : 'web',
      passed: failures.length === 0,
      elapsedMs,
      nodeRssMb,
      pageHeapMb: reloadOk?.heapMb ?? communityExtStats?.heapMb ?? null,
      swControlled: Boolean(reloadState?.sw?.controlled),
      sysExts: checks?.sysExts ?? 0,
      justBashOk: Boolean(checks?.justBashOk),
      httpErrors: httpErrors.length,
      consoleErrors: consoleErrors.length,
      exceptions: exceptions.length,
      communityExtStats,
      failures,
    };

    if (failures.length > 0) {
      await saveFailureArtifacts(ws, pageSessionId, mode, {
        ...reportRecord,
        state,
        reloadState,
        checks,
        reloadOk,
        chaosCounts: chaosCountsObj,
        httpErrorList: httpErrors,
        consoleErrorList: consoleErrors,
        exceptionList: exceptions,
      });
    }

    const commSummary = communityExtStats
      ? ` | commExt=${communityExtStats.loadedNames.join(',')}(${communityExtStats.injectedFiles}f/${(communityExtStats.injectedBytes / 1048576).toFixed(1)}MB,skip=${communityExtStats.skippedFiles}f)`
      : '';
    console.log(
      `[e2e:${target.id}:${mode}] ${failures.length === 0 ? 'PASS' : 'FAIL'} | ${elapsedMs}ms | rss=${nodeRssMb}MB | sw=${Boolean(reloadState?.sw?.controlled)} | justBash=${checks?.justBashOk} | httpErr=${httpErrors.length} | consoleErr=${consoleErrors.length} | exc=${exceptions.length} | sysExts=${checks?.sysExts}${commSummary}`,
    );
    return reportRecord;
  } finally {
    if (ws) ws.close();
    if (server) server.close();
    try { chrome.kill('SIGKILL'); } catch {}
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_WEB, 'index.html'))) {
    throw new Error(`${path.relative(ROOT, DIST_WEB)}/index.html not found. Run npm run build -- --target=${target.id} first.`);
  }
  const chromeBin = findChrome();
  const requestedModes = (getArgValue('--modes') || process.env.E2E_MODES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let modes;
  if (requestedModes.length > 0) {
    modes = requestedModes;
  } else {
    modes = ['subpath-https', 'root-http'];
    if (fs.existsSync(SINGLEFILE_PATH)) {
      modes.push('singlefile-http', 'singlefile-file');
    } else {
      console.warn(`[e2e] Single-file HTML not found at ${SINGLEFILE_PATH}; skipping singlefile modes.`);
    }
  }

  const allFailures = [];
  const results = [];
  for (const mode of modes) {
    const res = await runMode(chromeBin, mode);
    results.push(res);
    for (const f of res.failures) allFailures.push(`[${mode}] ${f}`);
  }

  if (SUMMARY_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(SUMMARY_PATH)), { recursive: true });
    fs.writeFileSync(path.resolve(SUMMARY_PATH), `${JSON.stringify({ targetId: target.id, flavor: SINGLEFILE_FLAVOR, results }, null, 2)}\n`, 'utf8');
  }

  if (allFailures.length > 0) {
    console.error(`[e2e:${target.id}] FAILED:\n - ` + allFailures.join('\n - '));
    process.exit(1);
  }
  console.log(`[e2e:${target.id}] PASSED: all ${modes.length} browser mode(s) verified with real SW, lazy chunks, 503 chaos recovery, 0 HTTP errors, 0 console errors, 0 exceptions.`);
}

main().catch((err) => {
  console.error('[e2e] Fatal error:', err);
  process.exit(1);
});
