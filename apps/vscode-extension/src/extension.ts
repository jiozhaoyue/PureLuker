import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import * as vscode from 'vscode';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

let localServer: http.Server | undefined;
let localPort = 0;
let sessionToken = '';

async function ensureLocalServer(
  webRoot: string,
  context: vscode.ExtensionContext,
): Promise<{ port: number; token: string }> {
  if (localServer && localPort > 0) {
    return { port: localPort, token: sessionToken };
  }
  const persistedToken = await context.secrets.get('pureluker.proxyToken');
  if (persistedToken && persistedToken.length >= 32) {
    sessionToken = persistedToken;
  } else {
    sessionToken = crypto.randomBytes(24).toString('hex');
    await context.secrets.store('pureluker.proxyToken', sessionToken);
  }
  const resolvedRoot = path.resolve(webRoot);
  const storageDir = context.globalStorageUri.fsPath;
  const portStatePath = path.join(storageDir, 'origin-port.json');

  localServer = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-PureLuker-Proxy-Key',
      });
      res.end();
      return;
    }

    if (urlObj.pathname === '/__pureluker_proxy__/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: true, shell: 'vscode', version: '1' }));
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/__pureluker_proxy__/v1/proxy') {
      if (req.headers['x-pureluker-proxy-key'] !== sessionToken) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      try {
        const spec = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const method = String(spec.method || 'POST').toUpperCase();
        const body =
          method === 'GET' || method === 'HEAD'
            ? undefined
            : typeof spec.bodyBase64 === 'string'
              ? Buffer.from(spec.bodyBase64, 'base64')
              : spec.body;
        const upstream = await fetch(spec.url, {
          method,
          headers: spec.headers || {},
          body,
        });
        const headers: Record<string, string> = { 'Access-Control-Allow-Origin': '*' };
        upstream.headers.forEach((v, k) => {
          if (!['content-length', 'transfer-encoding', 'connection'].includes(k.toLowerCase())) {
            headers[k] = v;
          }
        });
        res.writeHead(upstream.status, headers);
        if (upstream.body) {
          Readable.fromWeb(upstream.body as never).pipe(res);
        } else {
          res.end();
        }
      } catch (err) {
        console.error('[pureluker-vscode] proxy error:', err);
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Upstream proxy request failed' }));
      }
      return;
    }

    // Serve static dist/web assets with strict directory boundary guard
    let reqPath: string;
    try {
      reqPath = decodeURIComponent(urlObj.pathname === '/' ? '/index.html' : urlObj.pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const resolved = path.resolve(resolvedRoot, '.' + reqPath);
    if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const isFile = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
    if (!isFile && path.extname(reqPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const target = isFile ? resolved : path.join(resolvedRoot, 'index.html');
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
  });

  async function listenStablePort(server: http.Server, preferredPort: number): Promise<number> {
    const maxAttempts = 20;
    for (let i = 0; i < maxAttempts; i++) {
      const candidate = preferredPort + i;
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: Error) => {
            server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.off('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(candidate, '127.0.0.1');
        });
        return candidate;
      } catch {
        // port in use, try next deterministic port
      }
    }
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    return addr && typeof addr === 'object' ? addr.port : 0;
  }

  let savedPort = 0;
  try {
    if (fs.existsSync(portStatePath)) {
      savedPort = Number(JSON.parse(fs.readFileSync(portStatePath, 'utf8')).port) || 0;
    }
  } catch {}
  const configuredPort = Number(vscode.workspace.getConfiguration('pureluker').get('port', 43123)) || 43123;
  const preferredPort = savedPort > 0 ? savedPort : configuredPort;
  localPort = await listenStablePort(localServer!, preferredPort);
  try {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.writeFileSync(portStatePath, JSON.stringify({ port: localPort }), 'utf8');
  } catch {}
  return { port: localPort, token: sessionToken };
}

export function activate(context: vscode.ExtensionContext): void {
  const cmd = vscode.commands.registerCommand('pureluker.open', async () => {
    const webRoot = path.join(context.extensionPath, 'media', 'web');
    const { port, token } = await ensureLocalServer(webRoot, context);
    const panel = vscode.window.createWebviewPanel(
      'pureluker',
      'PureLuker',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    const frameUrl = `http://127.0.0.1:${port}/?pureluker_proxy=${encodeURIComponent(`http://127.0.0.1:${port}/__pureluker_proxy__/v1/proxy`)}&pureluker_proxy_key=${encodeURIComponent(token)}`;
    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#1A1A1E;overflow:hidden;}</style></head>
<body><iframe src="${frameUrl}" allow="clipboard-read; clipboard-write"></iframe></body>
</html>`;
  });
  context.subscriptions.push(cmd);
}

export function deactivate(): void {
  localServer?.close();
  localServer = undefined;
  localPort = 0;
}
