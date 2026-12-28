#!/usr/bin/env node
/**
 * PureLuker CLI Launcher (zero external dependencies).
 * Serves staged ./web static bundle (or repo ./dist/web) and optionally starts
 * the bundled stateless CORS proxy (proxy/node/server.mjs).
 * License: AGPL-3.0-only
 * Source: https://github.com/jiozhaoyue/PureLuker
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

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
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function parseArgs(argv) {
  const opts = {
    host: process.env.PURELUKER_HOST || '127.0.0.1',
    port: Number(process.env.PURELUKER_PORT || 8080),
    dir: '',
    proxy: false,
    proxyPort: Number(process.env.PURELUKER_PROXY_PORT || 8787),
    https: process.env.PURELUKER_HTTPS === '1' || process.env.PURELUKER_HTTPS === 'true',
    cert: process.env.PURELUKER_SSL_CERT || '',
    key: process.env.PURELUKER_SSL_KEY || '',
    help: false,
    license: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--license') opts.license = true;
    else if (a === '--proxy') opts.proxy = true;
    else if (a === '--https') opts.https = true;
    else if (a === '--cert' && argv[i + 1]) { opts.cert = path.resolve(argv[++i]); opts.https = true; }
    else if (a.startsWith('--cert=')) { opts.cert = path.resolve(a.slice(7)); opts.https = true; }
    else if (a === '--key' && argv[i + 1]) { opts.key = path.resolve(argv[++i]); opts.https = true; }
    else if (a.startsWith('--key=')) { opts.key = path.resolve(a.slice(6)); opts.https = true; }
    else if (a === '--host' && argv[i + 1]) opts.host = argv[++i];
    else if (a.startsWith('--host=')) opts.host = a.slice(7);
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else if (a === '--proxy-port' && argv[i + 1]) opts.proxyPort = Number(argv[++i]);
    else if (a.startsWith('--proxy-port=')) opts.proxyPort = Number(a.slice(13));
    else if (a === '--dir' && argv[i + 1]) opts.dir = path.resolve(argv[++i]);
    else if (a.startsWith('--dir=')) opts.dir = path.resolve(a.slice(6));
    else {
      console.error(`Unknown option: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function resolveWebRoot(explicitDir) {
  if (explicitDir) return explicitDir;
  const staged = path.join(pkgRoot, 'web');
  if (fs.existsSync(path.join(staged, 'index.html'))) return staged;
  const repoDist = path.resolve(pkgRoot, '..', '..', 'dist', 'web');
  if (fs.existsSync(path.join(repoDist, 'index.html'))) return repoDist;
  return staged;
}

function resolveStRoot() {
  const staged = path.join(pkgRoot, 'st');
  if (fs.existsSync(path.join(staged, 'index.html'))) return staged;
  const repoDist = path.resolve(pkgRoot, '..', '..', 'dist', 'sillytavern');
  if (fs.existsSync(path.join(repoDist, 'index.html'))) return repoDist;
  return null;
}

function resolveProxyScript() {
  const staged = path.join(pkgRoot, 'proxy', 'server.mjs');
  if (fs.existsSync(staged)) return staged;
  const repoProxy = path.resolve(pkgRoot, '..', '..', 'proxy', 'node', 'server.mjs');
  if (fs.existsSync(repoProxy)) return repoProxy;
  return null;
}

const opts = parseArgs(process.argv.slice(2));

if (opts.help) {
  console.log([
    'Usage: pureluker [options]',
    '',
    'Options:',
    '  --host <ip>           Bind host (default: 127.0.0.1)',
    '  --port <port>         HTTP/HTTPS port (default: 8080)',
    '  --https               Enable HTTPS (requires --cert and --key PEM files)',
    '  --cert <path>         TLS certificate PEM file path',
    '  --key <path>          TLS private key PEM file path',
    '  --dir <path>          Custom static web root directory',
    '  --proxy               Also start bundled stateless CORS proxy (node)',
    '  --proxy-port <port>   CORS proxy port (default: 8787)',
    '  --license             Print AGPL-3.0-only & corresponding source notice',
    '  -h, --help            Show help',
  ].join('\n'));
  process.exit(0);
}

if (opts.license) {
  const noticePath = path.join(pkgRoot, 'THIRD_PARTY_NOTICES.txt');
  const repoNoticePath = path.resolve(pkgRoot, '..', '..', 'THIRD_PARTY_NOTICES.txt');
  const target = fs.existsSync(noticePath) ? noticePath : repoNoticePath;
  if (fs.existsSync(target)) {
    console.log(fs.readFileSync(target, 'utf8'));
  } else {
    console.log('PureLuker — License: AGPL-3.0-only\nSource: https://github.com/jiozhaoyue/PureLuker');
  }
  process.exit(0);
}

if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
  console.error(`Invalid --port: ${opts.port}`);
  process.exit(2);
}

const webRoot = resolveWebRoot(opts.dir);
const stRoot = resolveStRoot();
if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
  console.error(`Static web bundle not found at: ${webRoot}\nRun "npm run build" in the PureLuker repository or pass --dir <path>.`);
  process.exit(1);
}

let proxyChild = null;
if (opts.proxy) {
  const proxyScript = resolveProxyScript();
  if (!proxyScript) {
    console.error('Bundled proxy/server.mjs not found.');
    process.exit(1);
  }
  proxyChild = spawn(process.execPath, [proxyScript], {
    stdio: 'inherit',
    env: { ...process.env, HOST: opts.host, PORT: String(opts.proxyPort) },
  });
}

const requestHandler = (req, res) => {
  const rawPath = (req.url || '/').split('?')[0];
  let rel;
  try {
    rel = decodeURIComponent(rawPath).replace(/^\/+/, '');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  if (rel.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  let activeRoot = webRoot;
  let subRel = rel;
  if (stRoot && (rel === 'st' || rel.startsWith('st/'))) {
    if (rel === 'st') {
      res.writeHead(302, { Location: '/st/' });
      res.end();
      return;
    }
    activeRoot = stRoot;
    subRel = rel.slice(3);
  }
  if (!subRel || subRel.endsWith('/')) subRel += 'index.html';
  const resolvedRoot = path.resolve(activeRoot);
  let filePath = path.resolve(resolvedRoot, subRel);
  const relCheck = path.relative(resolvedRoot, filePath);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    if (!fs.fstatSync(fd).isFile()) {
      fs.closeSync(fd);
      fd = undefined;
    }
  } catch {
    fd = undefined;
  }
  if (fd === undefined) {
    if (!path.extname(rel)) {
      filePath = path.join(resolvedRoot, 'index.html');
      try { fd = fs.openSync(filePath, 'r'); } catch { fd = undefined; }
    }
    if (fd === undefined) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath);
  const contentType = baseName === 'LICENSE' ? 'text/plain; charset=utf-8' : (MIME[ext] || 'application/octet-stream');
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': rel.startsWith('_assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(null, { fd, autoClose: true }).pipe(res);
};

let server;
if (opts.https) {
  if (!opts.cert || !opts.key) {
    console.error('--https requires --cert <cert.pem> and --key <key.pem>');
    process.exit(2);
  }
  server = https.createServer(
    {
      cert: fs.readFileSync(opts.cert),
      key: fs.readFileSync(opts.key),
    },
    requestHandler,
  );
} else {
  server = http.createServer(requestHandler);
}

const shutdown = () => {
  try { proxyChild?.kill('SIGTERM'); } catch {}
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(opts.port, opts.host, () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : opts.port;
  console.log(`[pureluker] Serving ${webRoot}`);
  const scheme = opts.https ? 'https' : 'http';
  console.log(`[pureluker] Open:   ${scheme}://${opts.host}:${actualPort}/`);
  if (stRoot) console.log(`[pureluker] PureTavern (/st/): ${scheme}://${opts.host}:${actualPort}/st/`);
  console.log('[pureluker] License: AGPL-3.0-only | Source: https://github.com/jiozhaoyue/PureLuker');
});
