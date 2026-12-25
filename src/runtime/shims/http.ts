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

export function request(): any {
  throw new Error('PureLuker browser runtime: direct node:http.request is disabled; use fetch / smartFetch.');
}
export const get = request;

export default {
  METHODS, STATUS_CODES, IncomingMessage, ServerResponse, Agent, globalAgent, Server, createServer, request, get,
};
