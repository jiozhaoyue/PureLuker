import { EventEmitter } from 'events';
import { vfs } from '../vfs/index.js';

export class StringDecoder {
  private dec = new TextDecoder('utf-8');
  constructor(public encoding = 'utf8') {}
  write(buf: Uint8Array): string { return this.dec.decode(buf, { stream: true }); }
  end(buf?: Uint8Array): string { return buf ? this.dec.decode(buf, { stream: false }) : this.dec.decode(); }
}

export const querystring = {
  parse(str: string): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    const params = new URLSearchParams(str || '');
    params.forEach((v, k) => {
      if (k in out) { const prev = out[k]; out[k] = Array.isArray(prev) ? [...prev, v] : [prev, v]; }
      else out[k] = v;
    });
    return out;
  },
  stringify(obj: Record<string, any>): string {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(obj || {})) {
      if (Array.isArray(v)) v.forEach((x) => params.append(k, String(x)));
      else if (v !== undefined) params.append(k, String(v));
    }
    return params.toString();
  },
  escape: encodeURIComponent,
  unescape: decodeURIComponent,
};

export function assert(cond: unknown, msg?: string): asserts cond {
  if (!cond) throw new Error(msg || 'Assertion failed');
}
(assert as any).ok = assert;
(assert as any).strictEqual = (a: unknown, b: unknown, msg?: string) => { if (a !== b) throw new Error(msg || `${a} !== ${b}`); };
(assert as any).deepStrictEqual = (a: unknown, b: unknown, msg?: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg || 'deepStrictEqual failed'); };

export const net = {
  isIP(input: string): number {
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(input)) return 4;
    if (input.includes(':')) return 6;
    return 0;
  },
  isIPv4: (s: string) => net.isIP(s) === 4,
  isIPv6: (s: string) => net.isIP(s) === 6,
  Socket: class Socket extends EventEmitter {},
  Server: class NetServer extends EventEmitter {},
  createServer: () => new EventEmitter(),
  createConnection: () => { throw new Error('PureLuker: TCP sockets are unavailable in browser.'); },
};

export const tls = {
  TLSSocket: class TLSSocket extends EventEmitter {},
  connect: () => { throw new Error('PureLuker: TLS sockets are unavailable in browser.'); },
  createSecureContext: () => ({}),
};

export const dns = {
  setDefaultResultOrder() {},
  lookup(_host: string, optsOrCb: any, maybeCb?: any) {
    const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
    queueMicrotask(() => cb?.(null, '127.0.0.1', 4));
  },
  promises: {
    lookup: async () => ({ address: '127.0.0.1', family: 4 }),
    resolve4: async () => ['127.0.0.1'],
    resolve6: async () => ['::1'],
  },
};

export const dgram = {
  createSocket: () => { throw new Error('PureLuker: UDP sockets are unavailable in browser.'); },
};

export const http2 = {
  connect: () => { throw new Error('PureLuker: node:http2 is unavailable in browser.'); },
  constants: {},
};

export const child_process = {
  spawn() { throw new Error('浏览器纯前端模式不支持本机进程调用（child_process），请连接原生后端使用此功能。'); },
  exec() { throw new Error('浏览器纯前端模式不支持本机命令执行（child_process），请连接原生后端使用此功能。'); },
  execFile() { throw new Error('浏览器纯前端模式不支持本机命令执行（child_process），请连接原生后端使用此功能。'); },
  execSync() { throw new Error('浏览器纯前端模式不支持本机命令执行（child_process），请连接原生后端使用此功能。'); },
  spawnSync() { return { status: 1, stdout: '', stderr: 'Unavailable in browser runtime', error: new Error('child_process unavailable in browser') }; },
  fork() { throw new Error('浏览器纯前端模式不支持 fork 子进程，请连接原生后端使用此功能。'); },
};

export const readline = {
  createInterface: () => Object.assign(new EventEmitter(), { question(_q: string, cb: (a: string) => void) { cb(''); }, close() {} }),
};

export const v8 = {
  getHeapStatistics: () => ({ heap_size_limit: 2 * 1024 * 1024 * 1024, used_heap_size: 64 * 1024 * 1024, total_heap_size: 128 * 1024 * 1024 }),
};

export const perf_hooks = {
  performance: globalThis.performance || { now: () => Date.now() },
};

export const moduleShim = {
  createRequire: () => {
    const req: any = (id: string) => {
      if (id.endsWith('.json')) {
        if (vfs.existsSync(id)) {
          try { return JSON.parse(vfs.readFileSync(id, 'utf8')); } catch {}
        }
        if (id.endsWith('package.json')) {
          return { name: 'luker', version: (globalThis as any).__PURELUKER_VERSION__ || '1.0.0' };
        }
        return {};
      }
      return {};
    };
    req.resolve = (id: string) => id;
    return req;
  },
  builtinModules: [],
};

export const timers = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
  setImmediate: (fn: (...a: any[]) => void, ...args: any[]) => globalThis.setTimeout(() => fn(...args), 0),
  clearImmediate: (id: any) => globalThis.clearTimeout(id),
  promises: {
    setTimeout: (ms: number, val?: any) => new Promise((r) => globalThis.setTimeout(() => r(val), ms)),
  },
};

export default {
  StringDecoder, querystring, assert, net, tls, dns, dgram, http2,
  child_process, readline, v8, perf_hooks, moduleShim, timers,
};
