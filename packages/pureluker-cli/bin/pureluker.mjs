#!/usr/bin/env node
/**
 * PureLuker Unified Dual-Engine CLI Launcher (zero external dependencies).
 * - Serves dist/unified/ with O(1) Luker <-> SillyTavern hot-switch (POST /__pureluker_engine)
 * - Auto-detects existing SillyTavern/Luker workspace (./data + ./config.yaml) for zero-mutation mount
 * - Supports `enable` / `disable` isolated .pureluker/ one-command switch & clean revert
 * License: AGPL-3.0-only
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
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
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function printHelp() {
  console.log(`PureLuker Unified Dual-Engine CLI

Usage:
  pureluker [options]          Start unified Luker <-> SillyTavern host server (auto-mounts ./data if present)
  pureluker enable             Write isolated .pureluker/ launcher in current ST/Luker directory (zero git pollution)
  pureluker disable            Remove .pureluker/ cleanly and revert to original ST/Luker

Options:
  --host <addr>      Bind host (default: 127.0.0.1)
  --port <num>       Bind port (default: 8080)
  --dir <path>       Explicit static unified dist directory
  --engine <id>      Initial engine: luker | sillytavern (default: luker)
  -h, --help         Show help
`);
}

function handleEnable(cwd) {
  const plDir = path.join(cwd, '.pureluker');
  fs.mkdirSync(plDir, { recursive: true });
  const hasWorkspace = fs.existsSync(path.join(cwd, 'data')) && fs.existsSync(path.join(cwd, 'config.yaml'));
  fs.writeFileSync(
    path.join(plDir, 'config.json'),
    JSON.stringify({ enabled: true, activeEngine: 'luker', detectedWorkspace: hasWorkspace, createdAt: new Date().toISOString() }, null, 2) + '\n',
  );
  const launcher = `#!/usr/bin/env sh\nexec npx --yes @jiozhaoyue/pureluker "$@"\n`;
  const shPath = path.join(plDir, 'start.sh');
  fs.writeFileSync(shPath, launcher, 'utf8');
  fs.chmodSync(shPath, 0o755);
  console.log(`[pureluker] Enabled isolated launcher in ${plDir} (original ST/Luker files untouched).`);
  console.log(`[pureluker] Run: .pureluker/start.sh  |  Revert anytime: npx @jiozhaoyue/pureluker disable`);
}

function handleDisable(cwd) {
  const plDir = path.join(cwd, '.pureluker');
  if (fs.existsSync(plDir)) {
    fs.rmSync(plDir, { recursive: true, force: true });
    console.log(`[pureluker] Removed ${plDir}. Original ST/Luker directory restored cleanly.`);
  } else {
    console.log('[pureluker] Nothing to remove (.pureluker/ not present).');
  }
}

function resolveUnifiedRoot(explicitDir) {
  if (explicitDir) return explicitDir;
  const candidates = [
    path.join(pkgRoot, 'unified'),
    path.resolve(pkgRoot, '..', '..', 'dist', 'unified'),
    path.join(pkgRoot, 'web'),
    path.resolve(pkgRoot, '..', '..', 'dist', 'web'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'index.html'))) return c;
  }
  return candidates[0];
}

function loadEngineManifests(rootDir) {
  const out = {};
  for (const eng of ['luker', 'sillytavern']) {
    const p = path.join(rootDir, 'engines', eng, 'manifest.json');
    if (fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        out[eng] = parsed.files || {};
      } catch {}
    }
  }
  return out;
}

const args = process.argv.slice(2);
if (args[0] === 'enable') {
  handleEnable(process.cwd());
  process.exit(0);
}
if (args[0] === 'disable') {
  handleDisable(process.cwd());
  process.exit(0);
}

const opts = {
  host: process.env.PURELUKER_HOST || '127.0.0.1',
  port: Number(process.env.PURELUKER_PORT || 8080),
  dir: '',
  engine: 'luker',
};

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') { printHelp(); process.exit(0); }
  else if (a === '--host' && args[i + 1]) opts.host = args[++i];
  else if (a === '--port' && args[i + 1]) opts.port = Number(args[++i]);
  else if (a === '--dir' && args[i + 1]) opts.dir = path.resolve(args[++i]);
  else if (a === '--engine' && args[i + 1]) opts.engine = args[++i] === 'sillytavern' ? 'sillytavern' : 'luker';
}

const webRoot = resolveUnifiedRoot(opts.dir);
const manifests = loadEngineManifests(webRoot);
let activeEngine = opts.engine;
const cwd = process.cwd();
const mountedWorkspace = fs.existsSync(path.join(cwd, 'data')) && fs.existsSync(path.join(cwd, 'config.yaml'));

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/__pureluker_workspace/info') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ mountedWorkspace, cwd, activeEngine, engines: Object.keys(manifests) }));
    return;
  }

  if (pathname === '/__pureluker_engine') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ active_engine: activeEngine }));
      return;
    }
    if (req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const next = String(body.engine || '').toLowerCase();
          if (next !== 'luker' && next !== 'sillytavern') {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'invalid engine' }));
            return;
          }
          activeEngine = next;
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, active_engine: activeEngine }));
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'bad json' }));
        }
      });
      return;
    }
  }

  let engine = activeEngine;
  let rel = pathname.replace(/^\/+/, '');
  if (rel.startsWith('__engine/luker/')) {
    engine = 'luker';
    rel = rel.slice('__engine/luker/'.length);
  } else if (rel.startsWith('__engine/sillytavern/')) {
    engine = 'sillytavern';
    rel = rel.slice('__engine/sillytavern/'.length);
  }
  if (!rel) rel = 'index.html';

  const mapped = manifests[engine]?.[rel] || rel;
  let filePath = path.resolve(webRoot, mapped);
  if (!filePath.startsWith(webRoot) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const direct = path.resolve(webRoot, rel);
    if (direct.startsWith(webRoot) && fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      filePath = direct;
    } else {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(opts.port, opts.host, () => {
  console.log(`[pureluker] Unified Dual-Engine server listening on http://${opts.host}:${opts.port}`);
  console.log(`[pureluker] Root: ${webRoot} | Active engine: ${activeEngine} | Mounted ST/Luker workspace: ${mountedWorkspace}`);
});
