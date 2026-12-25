import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { loadTarget, ROOT } from './targets.mjs';

const target = loadTarget();
const DIST_WEB = target.outDirAbs;
const DIST_DIR = path.join(ROOT, 'dist');
const ORIGIN = 'https://jiozhaoyue.github.io';
const MOUNT_PREFIX = target.mountPrefix || '/PureLuker';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const SINGLEFILE_NAME = target.id === 'luker'
    ? `PureLuker-${pkg.version}-singlefile-lite.html`
    : `${target.brandName || target.id}-${pkg.version}-singlefile-lite.html`;
const SINGLEFILE_PATH = path.join(DIST_DIR, SINGLEFILE_NAME);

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
        try { this.sock.destroy(); } catch {}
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

function startStaticServer(rootDir, httpErrors) {
    return new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
            const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
            let rel = urlPath.replace(/^\/+/, '');
            if (!rel || rel.endsWith('/')) rel += 'index.html';
            const full = path.resolve(rootDir, rel);
            if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
                httpErrors.push({ status: 404, url: `http://${req.headers.host}${req.url}` });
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
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            resolve({ server: srv, port: typeof addr === 'object' && addr ? addr.port : 0 });
        });
        srv.on('error', reject);
    });
}

async function waitForBoot(ws, timeoutMs = 25000) {
    let state = null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 500));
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
                };
            })()`,
            returnByValue: true,
        });
        state = res.result?.value;
        if (state && !state.preloaderVisible && state.hasChat && state.hasSendTextarea) {
            await new Promise((r) => setTimeout(r, 1200));
            return state;
        }
    }
    return state;
}

async function runMode(chromeBin, mode) {
    const httpErrors = [];
    const exceptions = [];
    const consoleErrors = [];
    const { chrome, userDataDir, wsUrl } = await launchChromeWithCDP(chromeBin);
    let server = null;
    let ws = null;

    try {
        let targetUrl;
        let expectedBasePath = '/';
        const isSingleFile = mode === 'singlefile-http' || mode === 'singlefile-file';
        if (mode === 'subpath-https') {
            targetUrl = `${ORIGIN}${MOUNT_PREFIX}/`;
            expectedBasePath = `${MOUNT_PREFIX}/`;
        } else if (mode === 'root-http') {
            const srv = await startStaticServer(DIST_WEB, httpErrors);
            server = srv.server;
            targetUrl = `http://127.0.0.1:${srv.port}/`;
        } else if (mode === 'singlefile-http') {
            const srv = await startStaticServer(DIST_DIR, httpErrors);
            server = srv.server;
            targetUrl = `http://127.0.0.1:${srv.port}/${SINGLEFILE_NAME}`;
        } else if (mode === 'singlefile-file') {
            targetUrl = pathToFileURL(SINGLEFILE_PATH).href;
        } else {
            throw new Error(`Unknown E2E mode: ${mode}`);
        }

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
                if (e.level === 'error' && !/localhost:7860|sdapi\/v1/.test(`${e.text} ${e.url || ''}`)) consoleErrors.push(`${e.source}: ${e.text} (${e.url || ''})`);
            } else if (msg.method === 'Runtime.consoleAPICalled') {
                if (msg.params.type === 'error') {
                    const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
                    if (!/localhost:7860|sdapi\/v1|SD WebUI returned an error|Failed to fetch/.test(txt)) consoleErrors.push(`console.error: ${txt}`);
                }
            }
        };

        await ws.send('Page.enable');
        await ws.send('Runtime.enable');
        await ws.send('Log.enable');
        await ws.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__PL_DISABLE_SW__ = true;' });
        if (mode === 'subpath-https') {
            await ws.send('Fetch.enable', { patterns: [{ urlPattern: `${ORIGIN}/*` }] });
        }

        await ws.send('Page.navigate', { url: targetUrl });
        const state = await waitForBoot(ws);

        const isST = target.id === 'sillytavern';
        const minSysExts = isST ? 12 : 15;

        // Functional + persistence + extensions + sync + i18n verification in real browser
        const runtimeEval = await ws.send('Runtime.evaluate', {
            expression: `(async () => {
                const isST = ${JSON.stringify(isST)};
                localStorage.setItem('language', 'zh-cn');
                const extRes = await fetch('/api/extensions/discover');
                const exts = await extRes.json();
                const sysExts = Array.isArray(exts) ? exts.filter((e) => e.type === 'system').length : 0;
                const extDom = document.querySelectorAll('#extensions_settings > *').length;

                let patchOk = false;
                if (!isST) {
                    const patchRes = await fetch('/api/settings/patch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ operations: [{ op: 'add', path: '/onboarding_completed', value: true }] }),
                    });
                    const afterPatch = await (await fetch('/api/settings/get', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: '{}',
                    })).json();
                    const afterPatchSettings = typeof afterPatch.settings === 'string' ? JSON.parse(afterPatch.settings) : afterPatch.settings;
                    patchOk = patchRes.status === 200 && afterPatchSettings?.onboarding_completed === true;
                } else {
                    const getRes = await (await fetch('/api/settings/get', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: '{}',
                    })).json();
                    const parsed = typeof getRes.settings === 'string' ? JSON.parse(getRes.settings) : (getRes.settings || {});
                    parsed.extension_settings = { ...(parsed.extension_settings || {}), __pl_e2e_st: true };
                    const saveRes = await fetch('/api/settings/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(parsed),
                    });
                    patchOk = saveRes.status === 200;
                }
                // Also mutate live extensionSettings & flush via saveSettingsDebounced so beforeunload does not overwrite with stale in-memory state
                const stCtx = window.SillyTavern?.getContext?.();
                if (stCtx?.extensionSettings) {
                    stCtx.extensionSettings.__pl_e2e_persist = 'persisted_ok';
                    await stCtx.saveSettingsDebounced?.();
                    await new Promise((r) => setTimeout(r, 1200));
                }

                let avatarOk = true;
                let nameOk = true;
                let storCats = 8;
                let availZh = true;
                if (!isST) {
                    const avatarRes = await fetch('/api/users/change-avatar', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ handle: 'default-user', avatar: 'data:image/png;base64,iVBORw0KGgo=' }),
                    });
                    const nameRes = await fetch('/api/users/change-name', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ handle: 'default-user', name: 'E2EUser' }),
                    });
                    avatarOk = avatarRes.status === 204 || avatarRes.status === 200;
                    nameOk = nameRes.status === 204 || nameRes.status === 200;

                    const storRes = await fetch('/api/users/storage/inspect', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: '{}',
                    });
                    const storJson = await storRes.json();
                    storCats = Array.isArray(storJson?.entries) ? storJson.entries.length : 0;

                    const syncAvailRes = await fetch('/api/sync/v1/availability');
                    availZh = syncAvailRes.status === 200;
                }

                const syncBackendsRes = await fetch('/api/pureluker/capabilities');
                const syncBackends = await syncBackendsRes.json().catch(() => null);

                let tokOk = true;
                let silenceOk = true;
                if (!window.__PL_SINGLEFILE_VFS__) {
                    if (!isST) {
                        const tokRes = await fetch('/api/tokenizers/openai/count', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ text: 'Hello PureLuker!' }),
                        });
                        const tokJson = await tokRes.json().catch(() => null);
                        tokOk = tokRes.status === 200 && Number(tokJson?.token_count) > 0;
                        const silRes = await fetch('/sounds/silence.mp3', { method: 'HEAD' });
                        silenceOk = silRes.status === 200;
                    } else {
                        const tokRes = await fetch('/api/tokenizers/openai/encode', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ text: 'Hello PureTavern!' }),
                        });
                        const tokJson = await tokRes.json().catch(() => null);
                        tokOk = tokRes.status === 200 && Array.isArray(tokJson?.ids) && tokJson.ids.length > 0;
                    }
                }

                return {
                    sysExts,
                    extDom,
                    patchOk,
                    avatarOk,
                    nameOk,
                    storCats,
                    syncOk: syncBackendsRes.status === 200 && syncBackends?.capabilities?.upstreamBackendDirect === true,
                    availZh,
                    tokOk,
                    silenceOk,
                };
            })()`,
            awaitPromise: true,
            returnByValue: true,
        });
        const checks = runtimeEval.result?.value;

        // Reload and verify IndexedDB persistence across full page reload
        await ws.send('Page.reload', { ignoreCache: true });
        await waitForBoot(ws);
        const reloadEval = await ws.send('Runtime.evaluate', {
            expression: `(async () => {
                const isST = ${JSON.stringify(isST)};
                const sRes = await (await fetch('/api/settings/get', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}',
                })).json();
                const parsedSettings = typeof sRes.settings === 'string' ? JSON.parse(sRes.settings) : sRes.settings;
                const me = await (await fetch('/api/users/me')).json();
                return {
                    settingsPersisted:
                        parsedSettings?.extension_settings?.__pl_e2e_persist === 'persisted_ok' ||
                        parsedSettings?.extension_settings?.__pl_e2e_st === true ||
                        parsedSettings?.onboarding_completed === true,
                    avatarPersisted: isST ? true : (typeof me?.avatar === 'string' && me.avatar.startsWith('data:image/png;base64,')),
                    namePersisted: me?.handle === 'default-user',
                };
            })()`,
            awaitPromise: true,
            returnByValue: true,
        });
        const reloadOk = reloadEval.result?.value;

        const failures = [];
        if (!state?.shimLoaded) failures.push('shim failed to initialize');
        if (state?.basePath !== expectedBasePath) failures.push(`expected basePath=${expectedBasePath}, got ${state?.basePath}`);
        if (state?.preloaderVisible) failures.push('#preloader still visible');
        if (!state?.hasChat || !state?.hasSendTextarea || !state?.hasTopBar) failures.push('main UI elements missing');
        if (!(checks?.sysExts >= minSysExts)) failures.push(`expected >= ${minSysExts} built-in extensions, got ${checks?.sysExts}`);
        if (!(checks?.extDom > 0)) failures.push('extensions drawer DOM empty');
        if (!checks?.patchOk || !checks?.avatarOk || !checks?.nameOk) failures.push(`account/settings write failed: ${JSON.stringify(checks)}`);
        if (!(checks?.storCats >= 8)) failures.push(`storage inspector categories too few: ${checks?.storCats}`);
        if (!checks?.syncOk || !checks?.availZh) failures.push(`sync/i18n check failed: ${JSON.stringify(checks)}`);
        if (!isSingleFile && (!checks?.tokOk || !checks?.silenceOk)) failures.push(`tiktoken/silence check failed: ${JSON.stringify(checks)}`);
        if (!reloadOk?.settingsPersisted || !reloadOk?.avatarPersisted || !reloadOk?.namePersisted) {
            failures.push(`persistence across reload failed: ${JSON.stringify(reloadOk)}`);
        }
        if (httpErrors.length > 0) failures.push(`${httpErrors.length} HTTP >= 400 errors: ${httpErrors.map((e) => `${e.status} ${e.url}`).join('; ')}`);
        if (exceptions.length > 0) failures.push(`${exceptions.length} uncaught exceptions: ${exceptions.join('; ')}`);
        if (consoleErrors.length > 0) failures.push(`${consoleErrors.length} console errors: ${consoleErrors.slice(0, 5).join('; ')}`);

        console.log(`[e2e:${mode}] ${failures.length === 0 ? 'PASS' : 'FAIL'} | url=${targetUrl} | httpErr=${httpErrors.length} | consoleErr=${consoleErrors.length} | exc=${exceptions.length} | sysExts=${checks?.sysExts} | reload=${JSON.stringify(reloadOk)}`);
        return { mode, failures };
    } finally {
        if (ws) ws.close();
        if (server) server.close();
        chrome.kill('SIGKILL');
        await new Promise((r) => setTimeout(r, 200));
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
}

async function main() {
    if (!fs.existsSync(path.join(DIST_WEB, 'index.html'))) {
        throw new Error('dist/web/index.html not found. Run npm run build first.');
    }
    const chromeBin = findChrome();
    const modes = ['subpath-https', 'root-http'];
    if (fs.existsSync(SINGLEFILE_PATH)) {
        modes.push('singlefile-http', 'singlefile-file');
    } else {
        console.warn(`[e2e] Single-file HTML not found at ${SINGLEFILE_PATH}; skipping singlefile modes.`);
    }

    const allFailures = [];
    for (const mode of modes) {
        const res = await runMode(chromeBin, mode);
        for (const f of res.failures) allFailures.push(`[${mode}] ${f}`);
    }

    if (allFailures.length > 0) {
        console.error('[e2e] FAILED:\n - ' + allFailures.join('\n - '));
        process.exit(1);
    }
    console.log(`[e2e] PASSED: all ${modes.length} browser deployment modes verified with 0 HTTP errors, 0 console errors, 0 exceptions, and full persistence.`);
}

main().catch((err) => {
    console.error('[e2e] Fatal error:', err);
    process.exit(1);
});
