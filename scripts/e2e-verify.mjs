import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { loadTarget } from './targets.mjs';

const target = loadTarget();
const DIST_WEB = target.outDirAbs;
const ORIGIN = 'https://jiozhaoyue.github.io';
const MOUNT_PREFIX = target.mountPrefix || '/PureLuker';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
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

class SimpleWS {
    constructor(wsUrl) {
        const u = new URL(wsUrl);
        this.buf = Buffer.alloc(0);
        this.handlers = new Map();
        this.nextId = 1;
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
                        upgraded = true;
                        this.buf = this.buf.subarray(idx + 4);
                        resolve();
                        this._drain();
                    }
                } else {
                    this._drain();
                }
            });
            this.sock.on('error', reject);
        });
    }

    _drain() {
        while (this.buf.length >= 2) {
            const b0 = this.buf[0];
            const b1 = this.buf[1];
            const opcode = b0 & 0x0f;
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
            if (this.buf.length < off + len) return;
            const payload = this.buf.subarray(off, off + len);
            this.buf = this.buf.subarray(off + len);
            if (opcode === 0x01) {
                const msg = JSON.parse(payload.toString('utf8'));
                if (msg.id && this.handlers.has(msg.id)) {
                    const { resolve, reject } = this.handlers.get(msg.id);
                    this.handlers.delete(msg.id);
                    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
                    else resolve(msg.result);
                } else if (msg.method) {
                    this.onEvent(msg);
                }
            }
        }
    }

    send(method, params = {}) {
        const id = this.nextId++;
        const text = JSON.stringify({ id, method, params });
        const payload = Buffer.from(text, 'utf8');
        const mask = crypto.randomBytes(4);
        let header;
        if (payload.length < 126) {
            header = Buffer.from([0x81, 0x80 | payload.length]);
        } else if (payload.length < 65536) {
            header = Buffer.alloc(4);
            header[0] = 0x81;
            header[1] = 0x80 | 126;
            header.writeUInt16BE(payload.length, 2);
        } else {
            header = Buffer.alloc(10);
            header[0] = 0x81;
            header[1] = 0x80 | 127;
            header.writeBigUInt64BE(BigInt(payload.length), 2);
        }
        const masked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
        this.sock.write(Buffer.concat([header, mask, masked]));
        return new Promise((resolve, reject) => this.handlers.set(id, { resolve, reject }));
    }

    close() {
        try {
            this.sock.destroy();
        } catch {}
    }
}

async function waitForCDP(port, chromeProc, getStderr, timeoutMs = 45000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (chromeProc.exitCode !== null) {
            throw new Error(`Chromium exited early with code ${chromeProc.exitCode}: ${getStderr()}`);
        }
        try {
            const data = await new Promise((resolve, reject) => {
                const req = http.get(`http://127.0.0.1:${port}/json/list`, (res) => {
                    let s = '';
                    res.on('data', (d) => (s += d));
                    res.on('end', () => {
                        try { resolve(JSON.parse(s)); } catch (e) { reject(e); }
                    });
                });
                req.on('error', reject);
                req.setTimeout(2000, () => req.destroy(new Error('timeout')));
            });
            const page = Array.isArray(data) && data.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
            if (page) return page.webSocketDebuggerUrl;
        } catch {}
        await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for Chromium CDP endpoint (${timeoutMs}ms): ${getStderr()}`);
}

async function launchChromeWithCDP(chromeBin, maxAttempts = 2) {
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const cdpPort = await getFreePort();
        const userDataDir = fs.mkdtempSync('/tmp/pureluker-e2e-');
        let stderrBuf = '';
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
            `--remote-debugging-port=${cdpPort}`,
            `--user-data-dir=${userDataDir}`,
            '--window-size=1440,900',
            'about:blank',
        ], { stdio: ['ignore', 'ignore', 'pipe'] });
        chrome.stderr?.on('data', (chunk) => {
            stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-2000);
        });
        try {
            const wsUrl = await waitForCDP(cdpPort, chrome, () => stderrBuf.trim());
            return { chrome, userDataDir, wsUrl };
        } catch (err) {
            lastErr = err;
            try { chrome.kill('SIGKILL'); } catch {}
            await new Promise((r) => setTimeout(r, 300));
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
    if (!filePath.startsWith(DIST_WEB) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return { status: 404, body: Buffer.from(`Not Found: ${pathname}`), mime: 'text/plain; charset=utf-8' };
    }
    const ext = path.extname(filePath).toLowerCase();
    return { status: 200, body: fs.readFileSync(filePath), mime: MIME[ext] || 'application/octet-stream' };
}

async function main() {
    if (!fs.existsSync(path.join(DIST_WEB, 'index.html'))) {
        throw new Error('dist/web/index.html not found. Run npm run build first.');
    }

    const chromeBin = findChrome();
    const targetUrl = `${ORIGIN}${MOUNT_PREFIX}/`;
    const { chrome, userDataDir, wsUrl } = await launchChromeWithCDP(chromeBin);

    const httpErrors = [];
    const exceptions = [];
    const consoleErrors = [];
    let ws;

    try {
        ws = new SimpleWS(wsUrl);
        await ws.ready;

        ws.onEvent = (msg) => {
            if (msg.method === 'Fetch.requestPaused') {
                const { requestId, request } = msg.params;
                if (request.url.startsWith(ORIGIN)) {
                    const res = resolveLocalFile(request.url);
                    if (res.status >= 400) httpErrors.push({ status: res.status, url: request.url });
                    ws.send('Fetch.fulfillRequest', {
                        requestId,
                        responseCode: res.status,
                        responseHeaders: [
                            { name: 'Content-Type', value: res.mime },
                            { name: 'Cache-Control', value: 'no-store' },
                        ],
                        body: res.body.toString('base64'),
                    }).catch(() => {});
                } else {
                    ws.send('Fetch.continueRequest', { requestId }).catch(() => {});
                }
            } else if (msg.method === 'Runtime.exceptionThrown') {
                const d = msg.params.exceptionDetails;
                exceptions.push(d.exception?.description || d.text || JSON.stringify(d));
            } else if (msg.method === 'Log.entryAdded') {
                const e = msg.params.entry;
                if (e.level === 'error') consoleErrors.push(`${e.source}: ${e.text} (${e.url || ''})`);
            } else if (msg.method === 'Runtime.consoleAPICalled') {
                if (msg.params.type === 'error') {
                    const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
                    consoleErrors.push(`console.error: ${txt}`);
                }
            }
        };

        await ws.send('Page.enable');
        await ws.send('Runtime.enable');
        await ws.send('Log.enable');
        await ws.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__PL_DISABLE_SW__ = true;' });
        await ws.send('Fetch.enable', { patterns: [{ urlPattern: `${ORIGIN}/*` }] });

        await ws.send('Page.navigate', { url: targetUrl });

        let state = null;
        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 600));
            const res = await ws.send('Runtime.evaluate', {
                expression: `(() => {
                    const pre = document.getElementById('preloader');
                    const preStyle = pre ? getComputedStyle(pre) : null;
                    const preVisible = Boolean(pre && preStyle && preStyle.display !== 'none' && preStyle.visibility !== 'hidden' && Number(preStyle.opacity) > 0.05);
                    return {
                        title: document.title,
                        readyState: document.readyState,
                        shimLoaded: Boolean(window.__PURELUKER_SHIM__),
                        basePath: window.__PURELUKER_SHIM__?.basePath || null,
                        preloaderVisible: preVisible,
                        hasTopBar: Boolean(document.getElementById('top-bar')),
                        hasChat: Boolean(document.getElementById('chat')),
                        hasSendTextarea: Boolean(document.getElementById('send_textarea')),
                        bodyTextLen: (document.body?.innerText || '').trim().length,
                    };
                })()`,
                returnByValue: true,
            });
            state = res.result?.value;
            if (state && !state.preloaderVisible && state.hasChat && state.hasSendTextarea) {
                await new Promise((r) => setTimeout(r, 1200));
                break;
            }
        }

        // Real browser verification of lazy-loaded tiktoken.browser.js chunk & audio redirect
        const runtimeChecks = await ws.send('Runtime.evaluate', {
            expression: `(async () => {
                const tokRes = await fetch('/api/tokenizers/openai/count', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: 'Hello PureLuker!' }),
                });
                const tokJson = await tokRes.json().catch(() => null);
                const silRes = await fetch('/sounds/silence.mp3', { method: 'HEAD' });
                return {
                    tokStatus: tokRes.status,
                    tokJson,
                    silenceStatus: silRes.status,
                };
            })()`,
            awaitPromise: true,
            returnByValue: true,
        });
        const checks = runtimeChecks.result?.value;
        console.log('[e2e] Runtime Checks:', JSON.stringify(checks, null, 2));

        console.log('[e2e] Subpath URL:', targetUrl);
        console.log('[e2e] DOM State:', JSON.stringify(state, null, 2));
        console.log(`[e2e] HTTP >= 400 count: ${httpErrors.length}`);
        for (const e of httpErrors) console.log(`  HTTP ${e.status}: ${e.url}`);
        console.log(`[e2e] Uncaught exceptions: ${exceptions.length}`);
        for (const ex of exceptions) console.log(`  EXC: ${ex}`);
        console.log(`[e2e] Console errors: ${consoleErrors.length}`);
        for (const ce of consoleErrors) console.log(`  ERR: ${ce}`);

        const failures = [];
        if (!state?.shimLoaded) failures.push('PureLuker shim failed to initialize');
        if (state?.basePath !== `${MOUNT_PREFIX}/`) failures.push(`Expected basePath=${MOUNT_PREFIX}, got ${state?.basePath}`);
        if (state?.preloaderVisible) failures.push('#preloader is still visible (boot hung)');
        if (!state?.hasChat || !state?.hasSendTextarea || !state?.hasTopBar) failures.push('Main Luker UI elements missing');
        if (checks?.tokStatus !== 200 || checks?.tokJson?.approximate !== false || !(checks?.tokJson?.count > 0)) {
            failures.push(`Browser lazy tiktoken check failed: ${JSON.stringify(checks)}`);
        }
        if (checks?.silenceStatus !== 200) {
            failures.push(`Slimmed silence.mp3 missing (status=${checks?.silenceStatus})`);
        }
        if (httpErrors.length > 0) failures.push(`${httpErrors.length} HTTP >= 400 errors detected`);
        if (exceptions.length > 0) failures.push(`${exceptions.length} uncaught JS exceptions detected`);
        if (consoleErrors.length > 0) failures.push(`${consoleErrors.length} console errors detected`);

        if (failures.length > 0) {
            console.error('[e2e] FAILED:\n - ' + failures.join('\n - '));
            process.exitCode = 1;
        } else {
            console.log('[e2e] PASSED: PureLuker booted cleanly under subpath with zero 404s and zero errors.');
        }
    } finally {
        if (ws) ws.close();
        chrome.kill('SIGKILL');
        await new Promise((r) => setTimeout(r, 200));
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
}

main().catch((err) => {
    console.error('[e2e] Fatal error:', err);
    process.exit(1);
});
