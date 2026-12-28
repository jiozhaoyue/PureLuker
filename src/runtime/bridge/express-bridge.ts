import { Buffer } from 'buffer';
import { IncomingMessage, ServerResponse } from '../shims/http.js';
import { vfs } from '../vfs/index.js';

export type ExpressAppLike = (req: IncomingMessage, res: ServerResponse, next?: (err?: any) => void) => void;

class MemoryCookieJar {
  private cookies = new Map<string, string>();
  private storageKey = "pureluker:session-cookies:" + String((globalThis as any).__PURELUKER_DB_NAME__ || "pureluker");

  constructor() {
    try {
      if (typeof sessionStorage !== "undefined") {
        const raw = sessionStorage.getItem(this.storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, string>;
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === "string" && v) this.cookies.set(k, v);
          }
        }
      }
    } catch {}
  }

  private persist(): void {
    try {
      if (typeof sessionStorage !== "undefined") {
        const obj: Record<string, string> = {};
        for (const [k, v] of this.cookies.entries()) obj[k] = v;
        sessionStorage.setItem(this.storageKey, JSON.stringify(obj));
      }
    } catch {}
  }

  clear(): void {
    this.cookies.clear();
    this.persist();
  }

  capture(setCookieHeader: string | string[] | undefined): void {
    if (!setCookieHeader) return;
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
    for (const raw of list) {
      const firstPart = raw.split(';')[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (/Max-Age=0/i.test(raw) || val === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
    this.persist();
  }

  toHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

export function createExpressBridge(app: ExpressAppLike) {
  const cookieJar = new MemoryCookieJar();
  const appAny = app as any;
  if (appAny?.response && !Object.prototype.isPrototypeOf.call(ServerResponse.prototype, appAny.response)) {
    const resProto = Object.create(ServerResponse.prototype);
    const parentProto = Object.getPrototypeOf(appAny.response);
    if (parentProto && parentProto !== Object.prototype) {
      Object.defineProperties(resProto, Object.getOwnPropertyDescriptors(parentProto));
    }
    Object.defineProperties(resProto, Object.getOwnPropertyDescriptors(appAny.response));
    appAny.response = resProto;
  }
  if (appAny?.request && !Object.prototype.isPrototypeOf.call(IncomingMessage.prototype, appAny.request)) {
    const reqProto = Object.create(IncomingMessage.prototype);
    const parentProto = Object.getPrototypeOf(appAny.request);
    if (parentProto && parentProto !== Object.prototype) {
      Object.defineProperties(reqProto, Object.getOwnPropertyDescriptors(parentProto));
    }
    Object.defineProperties(reqProto, Object.getOwnPropertyDescriptors(appAny.request));
    appAny.request = reqProto;
  }

  async function handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url, 'http://127.0.0.1');
    const req = new IncomingMessage();
    req.method = (request.method || 'GET').toUpperCase();
    req.url = `${url.pathname}${url.search}`;
    req.originalUrl = req.url;

    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    if (!headers.host) headers.host = url.host || '127.0.0.1';
    const jarHeader = cookieJar.toHeader();
    if (jarHeader) {
      headers.cookie = headers.cookie ? `${headers.cookie}; ${jarHeader}` : jarHeader;
    }
    req.headers = headers;

    let bodyBytes: Uint8Array | null = null;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        const ab = await request.arrayBuffer();
        if (ab.byteLength > 0) {
          bodyBytes = new Uint8Array(ab);
          if (!headers['content-length']) {
            headers['content-length'] = String(bodyBytes.byteLength);
          }
        }
      } catch {
        bodyBytes = null;
      }
    }

    return new Promise<Response>((resolve) => {
      let resolved = false;
      let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
      const bufferedChunks: Uint8Array[] = [];
      let streamEnded = false;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          for (const c of bufferedChunks) controller.enqueue(c);
          bufferedChunks.length = 0;
          if (streamEnded) {
            try { controller.close(); } catch {}
          }
        },
      });

      const finishResponse = (status: number, resHeadersMap: Map<string, string | string[]>) => {
        if (resolved) return;
        resolved = true;
        const outHeaders = new Headers();
        for (const [k, v] of resHeadersMap.entries()) {
          if (k === 'set-cookie') {
            cookieJar.capture(v);
            continue;
          }
          if (Array.isArray(v)) {
            for (const item of v) outHeaders.append(k, item);
          } else {
            outHeaders.set(k, v);
          }
        }
        const noBody = status === 204 || status === 304 || req.method === 'HEAD';
        resolve(new Response(noBody ? null : stream, { status, headers: outHeaders }));
      };

      const res = new ServerResponse(req, {
        onHead(status, resHeadersMap) {
          finishResponse(status, resHeadersMap);
        },
        onChunk(chunk) {
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          if (streamController) {
            try { streamController.enqueue(copy); } catch {}
          } else {
            bufferedChunks.push(copy);
          }
        },
        onEnd() {
          streamEnded = true;
          if (!resolved) {
            finishResponse(res.statusCode || 200, new Map(Object.entries(res.getHeaders())));
          }
          if (streamController) {
            try { streamController.close(); } catch {}
          }
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            void vfs.flush();
          }
        },
      });

      // Push request body into IncomingMessage stream after Express attaches listeners
      queueMicrotask(() => {
        if (bodyBytes && bodyBytes.byteLength > 0) {
          req.push(Buffer.from(bodyBytes));
        }
        req.complete = true;
        req.push(null);
      });

      try {
        app(req, res, (err?: any) => {
          if (res.finished) return;
          if (err) {
            res.statusCode = err.status || err.statusCode || 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || String(err) }));
          } else {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'text/plain');
            res.end('Not Found');
          }
        });
      } catch (err: any) {
        if (!res.finished) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        }
      }
    });
  }

  return { handleRequest, cookieJar };
}
