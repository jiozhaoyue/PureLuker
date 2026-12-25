import { EventEmitter } from 'events';

export const noopMiddleware = () => (_req: any, _res: any, next: () => void) => next();

export const helmet = noopMiddleware;
export const compression = Object.assign(noopMiddleware, { filter: () => false });
export const responseTime = noopMiddleware;
export const hostValidation = noopMiddleware;
export const isHostAllowed = () => true;
export const hostValidationMiddleware = noopMiddleware;

export function getWebpackServeMiddleware() {
  const mw: any = (_req: any, _res: any, next: () => void) => next();
  mw.runWebpackCompiler = async () => {};
  mw.dispose = () => {};
  return mw;
}

export function isDocker(): boolean { return false; }
export const commandExists = Object.assign(
  async () => { throw new Error('command-exists unavailable in browser'); },
  { sync: () => false },
);
export async function open(): Promise<void> {}

const passthrough = (s: unknown) => String(s ?? '');
export const chalk: any = new Proxy(passthrough, {
  get: () => chalk,
  apply: (_t, _thisArg, args) => args.map(String).join(' '),
});

export class RateLimiterRes {
  remainingPoints = 999;
  msBeforeNext = 0;
  consumedPoints = 0;
  isFirstInDuration = false;
}
export class RateLimiterMemory {
  async consume() { return new RateLimiterRes(); }
  async get() { return null; }
  async delete() { return true; }
  async penalty() {}
  async reward() {}
}

export class Agent extends EventEmitter {
  constructor(_opts?: any) { super(); }
  destroy() {}
}
export class ProxyAgent extends Agent {}
const dummyLoader = async () => Agent;
export const proxies: Record<string, [() => Promise<any>, () => Promise<any>]> = {
  http: [dummyLoader, dummyLoader],
  https: [dummyLoader, dummyLoader],
  socks: [dummyLoader, dummyLoader],
  socks4: [dummyLoader, dummyLoader],
  socks4a: [dummyLoader, dummyLoader],
  socks5: [dummyLoader, dummyLoader],
  socks5h: [dummyLoader, dummyLoader],
};

export class WebSocketServer extends EventEmitter {
  clients = new Set<any>();
  handleUpgrade(_req: any, _socket: any, _head: any, cb?: (ws: any) => void) {
    cb?.(new EventEmitter());
  }
  close(cb?: () => void) { cb?.(); }
}
export const WebSocket = globalThis.WebSocket;

export const CheckRepoActions = { IS_REPO_ROOT: 'root', BARE: 'bare', IN_TREE: 'tree' };
export function simpleGit() {
  const err = () => Promise.reject(new Error('浏览器纯前端模式不支持本地 Git CLI（simple-git），请连接原生后端或使用内置扩展功能。'));
  return new Proxy({}, { get: () => err });
}

export function unavailableStub(name: string) {
  return new Proxy(function () { throw new Error(`${name} is unavailable in PureLuker browser runtime.`); }, {
    get(_t, prop) {
      if (prop === '__esModule') return true;
      if (prop === 'default') return unavailableStub(name);
      return () => { throw new Error(`${name}.${String(prop)} is unavailable in PureLuker browser runtime.`); };
    },
  });
}

import {
  createTiktokenTokenizer,
  createTiktokenTokenizerForEncoding,
} from './tiktoken-adapter.js';

export function get_encoding(name: string) {
  return createTiktokenTokenizerForEncoding(name);
}
export function encoding_for_model(model: string) {
  return createTiktokenTokenizer(model);
}
