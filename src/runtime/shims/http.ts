import { EventEmitter } from 'events';
import { Buffer } from 'buffer';
import { Readable, Writable } from './stream.js';

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'];
export const STATUS_CODES: Record<number, string> = {
  100: 'Continue', 101: 'Switching Protocols',
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content',
  301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed',
  408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 413: 'Payload Too Large', 415: 'Unsupported Media Type',
  422: 'Unprocessable Entity', 429: 'Too Many Requests',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

export class IncomingMessage extends Readable {
  httpVersion = '1.1';
  httpVersionMajor = 1;
  httpVersionMinor = 1;
  complete = false;
  method = 'GET';
  url = '/';
  originalUrl = '/';
  headers: Record<string, string | string[] | undefined> = {};
  rawHeaders: string[] = [];
  socket: any;
  connection: any;
  aborted = false;

  constructor(socket?: any) {
    super();
    this.socket = socket || {
      remoteAddress: '127.0.0.1',
      remotePort: 0,
      encrypted: false,
      setTimeout() {},
      destroy() {},
      on() { return this; },
      once() { return this; },
      removeListener() { return this; },
    };
    this.connection = this.socket;
  }

  setTimeout(_ms: number, _cb?: () => void): this { return this; }
}

export class ServerResponse extends Writable {
  statusCode = 200;
  statusMessage = 'OK';
  headersSent = false;
  finished = false;
  locals: Record<string, any> = {};
  req?: IncomingMessage;
  socket: any;
  private _headers = new Map<string, string | string[]>();
  private _headerNames = new Map<string, string>();
  private _onHead?: (status: number, headers: Map<string, string | string[]>) => void;
  private _onChunk?: (chunk: Uint8Array) => void;
  private _onEnd?: () => void;

  constructor(req?: IncomingMessage, hooks?: {
    onHead?: (status: number, headers: Map<string, string | string[]>) => void;
    onChunk?: (chunk: Uint8Array) => void;
    onEnd?: () => void;
  }) {
    super();
    this.req = req;
    this.socket = req?.socket || { remoteAddress: '127.0.0.1', writable: true };
    this._onHead = hooks?.onHead;
    this._onChunk = hooks?.onChunk;
    this._onEnd = hooks?.onEnd;
  }

  setHeader(name: string, value: string | number | string[]): this {
    const key = name.toLowerCase();
    this._headerNames.set(key, name);
    this._headers.set(key, Array.isArray(value) ? value.map(String) : String(value));
    return this;
  }

  getHeader(name: string): string | string[] | undefined {
    return this._headers.get(name.toLowerCase());
  }

  getHeaders(): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of this._headers.entries()) out[k] = v;
    return out;
  }

  getHeaderNames(): string[] {
    return Array.from(this._headers.keys());
  }

  hasHeader(name: string): boolean {
    return this._headers.has(name.toLowerCase());
  }

  removeHeader(name: string): void {
    const key = name.toLowerCase();
    this._headers.delete(key);
    this._headerNames.delete(key);
  }

  appendHeader(name: string, value: string | string[]): this {
    const prev = this.getHeader(name);
    if (!prev) return this.setHeader(name, value);
    const list = Array.isArray(prev) ? prev : [prev];
    const next = Array.isArray(value) ? [...list, ...value] : [...list, value];
    return this.setHeader(name, next);
  }

  writeHead(statusCode: number, statusMessageOrHeaders?: any, maybeHeaders?: any): this {
    this.statusCode = statusCode;
    let headersObj: Record<string, any> | undefined;
    if (typeof statusMessageOrHeaders === 'string') {
      this.statusMessage = statusMessageOrHeaders;
      headersObj = maybeHeaders;
    } else {
      this.statusMessage = STATUS_CODES[statusCode] || 'OK';
      headersObj = statusMessageOrHeaders;
    }
    if (headersObj && typeof headersObj === 'object') {
      for (const [k, v] of Object.entries(headersObj)) {
        if (v !== undefined) this.setHeader(k, v as any);
      }
    }
    this.flushHeaders();
    return this;
  }

  flushHeaders(): void {
    if (this.headersSent) return;
    this.headersSent = true;
    this._onHead?.(this.statusCode, this._headers);
  }

  override _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
    this.flushHeaders();
    if (chunk !== undefined && chunk !== null) {
      const buf = typeof chunk === 'string'
        ? Buffer.from(chunk, (encoding as BufferEncoding) || 'utf8')
        : chunk instanceof Uint8Array
          ? chunk
          : Buffer.from(String(chunk), 'utf8');
      this._onChunk?.(buf);
    }
    cb();
  }

  override end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (this.finished) return this;
    this.flushHeaders();
    super.end(chunkOrCb, encodingOrCb, maybeCb);
    this.finished = true;
    this._onEnd?.();
    return this;
  }

  writeContinue(): void {}
  setTimeout(_ms: number, _cb?: () => void): this { return this; }
}

export class Agent extends EventEmitter {
  options: Record<string, any>;
  constructor(opts: Record<string, any> = {}) { super(); this.options = opts; }
  destroy(): void {}
}

export let globalAgent = new Agent({ keepAlive: true });

export class Server extends EventEmitter {
  listen(...args: any[]): this {
    const cb = args.find((a) => typeof a === 'function');
    if (cb) queueMicrotask(cb);
    return this;
  }
  close(cb?: () => void): this { if (cb) queueMicrotask(cb); return this; }
  address() { return { address: '127.0.0.1', family: 'IPv4', port: 0 }; }
}

export function createServer(_optsOrListener?: any, _listener?: any): Server {
  return new Server();
}

export class ClientRequest extends Writable {
  method: string;
  path: string;
  headers: Record<string, string> = {};
  aborted = false;
  private _url: string;
  private _chunks: Uint8Array[] = [];
  private _controller = new AbortController();
  private _sent = false;

  constructor(url: string, opts: Record<string, any> = {}, cb?: (res: IncomingMessage) => void) {
    super();
    this._url = url;
    this.method = String(opts.method || 'GET').toUpperCase();
    try {
      const u = new URL(url);
      this.path = `${u.pathname}${u.search}`;
    } catch {
      this.path = '/';
    }
    if (opts.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        if (v !== undefined && v !== null) {
          this.headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
        }
      }
    }
    if (cb) this.once('response', cb);
  }

  setHeader(name: string, value: string | number | string[]): this {
    this.headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    return this;
  }
  getHeader(name: string): string | undefined { return this.headers[name.toLowerCase()]; }
  removeHeader(name: string): void { delete this.headers[name.toLowerCase()]; }
  setTimeout(_ms: number, _cb?: () => void): this { return this; }
  setNoDelay(): this { return this; }
  flushHeaders(): void {}

  override destroy(err?: Error): this {
    if (!this.aborted) {
      this.aborted = true;
      this._controller.abort(err);
      if (err) queueMicrotask(() => this.emit('error', err));
    }
    return this;
  }

  abort(): void { this.destroy(); }

  override _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
    if (chunk !== undefined && chunk !== null) {
      const buf = typeof chunk === 'string'
        ? Buffer.from(chunk, (encoding as BufferEncoding) || 'utf8')
        : chunk instanceof Uint8Array
          ? chunk
          : Buffer.from(String(chunk), 'utf8');
      this._chunks.push(buf);
    }
    cb();
  }

  override end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (this._sent) return this;
    this._sent = true;
    super.end(chunkOrCb, encodingOrCb, maybeCb);
    void this._dispatch();
    return this;
  }

  private async _dispatch(): Promise<void> {
    if (this.aborted) return;
    const outbound = (globalThis as any).__PURELUKER_OUTBOUND_FETCH__ as
      | ((url: string, init?: RequestInit) => Promise<Response>)
      | undefined;
    const fetchFn = outbound || globalThis.fetch?.bind(globalThis);
    if (typeof fetchFn !== 'function') {
      this.emit('error', new Error('PureLuker browser runtime: fetch is unavailable for node:http.request'));
      return;
    }

    const reqHeaders: Record<string, string> = {};
    const forbidden = new Set(['host', 'content-length', 'connection', 'accept-encoding']);
    for (const [k, v] of Object.entries(this.headers)) {
      if (!forbidden.has(k.toLowerCase())) reqHeaders[k] = v;
    }

    const hasBody = this.method !== 'GET' && this.method !== 'HEAD' && this._chunks.length > 0;
    const bodyBuf = hasBody ? Buffer.concat(this._chunks) : undefined;

    try {
      const resp = await fetchFn(this._url, {
        method: this.method,
        headers: reqHeaders,
        body: bodyBuf as any,
        signal: this._controller.signal,
        redirect: 'manual',
      });
      if (this.aborted) return;

      const msg = new IncomingMessage();
      (msg as any).statusCode = resp.status;
      (msg as any).statusMessage = resp.statusText || STATUS_CODES[resp.status] || '';
      const rawHeaders: string[] = [];
      resp.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        // fetch transparently decompresses responses; strip encoding/length to avoid double gunzip in consumers
        if (lower === 'content-encoding' || lower === 'content-length') return;
        msg.headers[lower] = value;
        rawHeaders.push(key, value);
      });
      msg.rawHeaders = rawHeaders;
      this.emit('response', msg);

      if (!resp.body) {
        msg.complete = true;
        msg.push(null);
        return;
      }

      const reader = resp.body.getReader();
      try {
        while (!this.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) msg.push(Buffer.from(value));
        }
        msg.complete = true;
        msg.push(null);
      } catch (readErr) {
        if (!this.aborted) msg.destroy(readErr instanceof Error ? readErr : new Error(String(readErr)));
      }
    } catch (err) {
      if (!this.aborted) this.emit('error', err instanceof Error ? err : new Error(String(err)));
    }
  }
}

function normalizeRequestArgs(urlOrOpts: any, optsOrCb?: any, maybeCb?: any): {
  url: string;
  opts: Record<string, any>;
  cb?: (res: IncomingMessage) => void;
} {
  let opts: Record<string, any> = {};
  let cb: ((res: IncomingMessage) => void) | undefined;
  let url = '';

  if (typeof urlOrOpts === 'string' || urlOrOpts instanceof URL) {
    url = String(urlOrOpts);
    if (typeof optsOrCb === 'function') {
      cb = optsOrCb;
    } else if (optsOrCb && typeof optsOrCb === 'object') {
      opts = optsOrCb;
      if (typeof maybeCb === 'function') cb = maybeCb;
    }
  } else if (urlOrOpts && typeof urlOrOpts === 'object') {
    opts = urlOrOpts;
    if (typeof optsOrCb === 'function') cb = optsOrCb;
    const protocol = opts.protocol || 'http:';
    const host = opts.hostname || opts.host || '127.0.0.1';
    const portPart = opts.port && !String(host).includes(':') ? `:${opts.port}` : '';
    const reqPath = opts.path || '/';
    url = `${protocol}//${host}${portPart}${reqPath}`;
  }
  return { url, opts, cb };
}

export function request(urlOrOpts: any, optsOrCb?: any, maybeCb?: any): ClientRequest {
  const { url, opts, cb } = normalizeRequestArgs(urlOrOpts, optsOrCb, maybeCb);
  return new ClientRequest(url, opts, cb);
}

export function get(urlOrOpts: any, optsOrCb?: any, maybeCb?: any): ClientRequest {
  const { url, opts, cb } = normalizeRequestArgs(urlOrOpts, optsOrCb, maybeCb);
  const req = new ClientRequest(url, { ...opts, method: 'GET' }, cb);
  req.end();
  return req;
}

export default {
  METHODS, STATUS_CODES, IncomingMessage, ServerResponse, ClientRequest, Agent, globalAgent, Server, createServer, request, get,
};
