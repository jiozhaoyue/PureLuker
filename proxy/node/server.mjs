#!/usr/bin/env node
/**
 * PureLuker Stateless CORS Proxy (Zero-Dependency Node.js 20+)
 * License: AGPL-3.0-only
 */
import http from 'node:http';
import { Readable } from 'node:stream';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const PROXY_KEY = process.env.PURELUKER_PROXY_KEY || '';
const ALLOW_ORIGIN = process.env.CORS_ALLOW_ORIGIN || '*';
const ALLOW_PRIVATE_UPSTREAM = process.env.ALLOW_PRIVATE_UPSTREAM === '1';

function isBlockedPrivateTarget(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
    if (/^127\./.test(host) || /^10\./.test(host) || /^169\.254\./.test(host) || /^0\./.test(host)) return true;
    if (/^192\.168\./.test(host)) return true;
    const m172 = host.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    return false;
  } catch {
    return true;
  }
}

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade', 'host', 'content-length',
]);

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOW_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-PureLuker-Proxy-Key');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, X-Upstream-Status');
}

function sendJson(res, status, payload) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function checkAuth(req) {
  if (!PROXY_KEY) return true;
  const direct = req.headers['x-pureluker-proxy-key'];
  if (direct === PROXY_KEY) return true;
  const auth = req.headers['authorization'] || '';
  if (typeof auth === 'string' && auth.startsWith('Bearer ') && auth.slice(7) === PROXY_KEY) {
    return true;
  }
  return false;
}

function readBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  if (req.method === 'GET' && urlObj.pathname === '/v1/health') {
    sendJson(res, 200, {
      ok: true,
      status: 'ok',
      protocol: 'pure-luker-generation-proxy',
      protocolVersion: 1,
      service: 'pureluker-cors-proxy',
      runtime: 'node',
      version: '1',
    });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/v1/proxy') {
    if (!checkAuth(req)) {
      sendJson(res, 401, { error: 'Unauthorized: invalid or missing X-PureLuker-Proxy-Key' });
      return;
    }

    let rawSpec;
    try {
      rawSpec = JSON.parse(await readBody(req));
    } catch (err) {
      sendJson(res, 400, { error: `Invalid JSON body: ${err.message}` });
      return;
    }
    const spec = rawSpec && typeof rawSpec.request === 'object' && rawSpec.request !== null ? rawSpec.request : rawSpec;

    let targetUrl;
    try {
      if (!spec || typeof spec.url !== 'string') throw new Error('missing');
      targetUrl = new URL(spec.url);
      if (targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') {
        throw new Error('scheme');
      }
    } catch {
      sendJson(res, 400, { error: 'Field "url" must be an http(s) URL' });
      return;
    }

    if (!PROXY_KEY && !ALLOW_PRIVATE_UPSTREAM && isBlockedPrivateTarget(targetUrl.href)) {
      sendJson(res, 403, { error: 'Private/loopback upstream targets require PURELUKER_PROXY_KEY or ALLOW_PRIVATE_UPSTREAM=1' });
      return;
    }

    const method = (typeof spec.method === 'string' ? spec.method : 'POST').toUpperCase();
    const outHeaders = new Headers();
    if (spec.headers && typeof spec.headers === 'object' && !Array.isArray(spec.headers)) {
      for (const [k, v] of Object.entries(spec.headers)) {
        const lower = k.toLowerCase();
        if (lower === '__proto__' || lower === 'constructor' || lower === 'prototype') continue;
        if (!HOP_BY_HOP.has(lower) && typeof v === 'string') {
          try { outHeaders.set(k, v); } catch {}
        }
      }
    }

    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });

    const reqBody =
      method === 'GET' || method === 'HEAD'
        ? undefined
        : typeof spec.bodyBase64 === 'string'
          ? Buffer.from(spec.bodyBase64, 'base64')
          : (spec.body ?? undefined);

    try {
      const upstream = await fetch(targetUrl, {
        method,
        headers: outHeaders,
        body: reqBody,
        signal: ac.signal,
      });

      const respHeaders = {};
      upstream.headers.forEach((value, key) => {
        if (!HOP_BY_HOP.has(key.toLowerCase()) && !key.toLowerCase().startsWith('access-control-')) {
          respHeaders[key] = value;
        }
      });
      respHeaders['X-Upstream-Status'] = String(upstream.status);
      setCors(res);
      res.writeHead(upstream.status, respHeaders);

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 502, { error: `Upstream request failed: ${err.message}` });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[pureluker-cors-proxy] listening on http://${HOST}:${PORT}`);
});
