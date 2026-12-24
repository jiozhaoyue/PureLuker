import { createVirtualApp, canHandlePath } from './router.js';
import { BridgeClient } from './bridge-client.js';
import { GenerationTransportState } from './transport-state.js';
import { RemoteBackendClient } from './remote-backend-client.js';
import { NativeBackendClient } from './native-backend-client.js';
import { installTransportUi } from './transport-ui.js';
import { installDynamicBranding } from './branding.js';

const nativeFetch = globalThis.fetch.bind(globalThis);
const transportState = new GenerationTransportState({ restorePersisted: true });
const remoteClient = new RemoteBackendClient(nativeFetch, transportState);
const nativeClient = new NativeBackendClient(nativeFetch, transportState);
const bridgeClient = new BridgeClient({
  directFetch: nativeFetch,
  transportState,
  remoteClient,
});
const app = createVirtualApp({
  bridge: bridgeClient,
  transportState,
});

function detectBasePath(): string {
  try {
    const script =
      typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
    if (script?.src) {
      const u = new URL(script.src);
      return u.pathname.replace(/[^/]*$/, '');
    }
    if (globalThis.location?.pathname) {
      const p = globalThis.location.pathname;
      return p.endsWith('/') ? p : p.replace(/[^/]*$/, '');
    }
  } catch {
    // fallback
  }
  return '/';
}

const BASE_PATH = detectBasePath();

const STATIC_ROOT_RE =
  /^\/(?:scripts|lib|css|img|webfonts|locales|presets|sounds|assets|data|default-user|docs)\/|^\/(?:lib\.core\.bundle\.js|lib\.optional\.bundle\.js|codemirror\.bundle\.js|script\.js|lib\.js|init\.js|style\.css)$/;

function normalizeApiPath(pathname: string): string {
  if (BASE_PATH !== '/' && pathname.startsWith(BASE_PATH)) {
    return '/' + pathname.slice(BASE_PATH.length);
  }
  return pathname;
}

function rewriteStaticUrlIfNeeded(parsed: URL): string | null {
  if (BASE_PATH === '/') return null;
  if (parsed.pathname.startsWith(BASE_PATH)) return null;
  if (STATIC_ROOT_RE.test(parsed.pathname)) {
    return `${parsed.origin}${BASE_PATH}${parsed.pathname.slice(1)}${parsed.search}${parsed.hash}`;
  }
  return null;
}

async function dispatchApiRequest(apiPath: string, search: string, req: Request): Promise<Response> {
  // PureLuker local capability inspection always runs locally
  if (apiPath === '/api/pureluker/capabilities') {
    return app.fetch(req);
  }

  // Native ST / Luker backend mode: forward API calls directly when connected
  if (transportState.mode === 'native' && transportState.getConnectedNative()) {
    try {
      return await nativeClient.forward(apiPath, search, req);
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: {
            message: err instanceof Error ? err.message : 'Native backend request failed.',
            code: 'NATIVE_BACKEND_ERROR',
          },
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }

  return app.fetch(req);
}

(globalThis as Record<string, unknown>).__PURELUKER_APP__ = app;
(globalThis as Record<string, unknown>).__PURELUKER_BASE_PATH__ = BASE_PATH;
(globalThis as Record<string, unknown>).__PURELUKER_TRANSPORT__ = {
  state: transportState,
  remote: remoteClient,
  native: nativeClient,
  bridge: bridgeClient,
};
(globalThis as Record<string, unknown>).__PURELUKER_SHIM__ = {
  version: '0.0.1',
  basePath: BASE_PATH,
  app,
  transportState,
  remoteClient,
  nativeClient,
  bridgeClient,
};

globalThis.fetch = async function pureLukerFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const urlStr =
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    const parsed = new URL(urlStr, globalThis.location?.href || 'https://pureluker.local/');
    const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
    if (sameOrigin) {
      const apiPath = normalizeApiPath(parsed.pathname);
      if (canHandlePath(apiPath)) {
        const canonicalUrl = `${parsed.origin}${apiPath}${parsed.search}`;
        const req =
          input instanceof Request
            ? new Request(canonicalUrl, input)
            : new Request(canonicalUrl, init);
        return await dispatchApiRequest(apiPath, parsed.search, req);
      }
      const rewrittenStatic = rewriteStaticUrlIfNeeded(parsed);
      if (rewrittenStatic) {
        return nativeFetch(rewrittenStatic, init);
      }
    }
  } catch {
    // Pass through non-standard URLs
  }
  return nativeFetch(input, init);
};

if (typeof XMLHttpRequest !== 'undefined') {
  interface PatchedXHR extends XMLHttpRequest {
    __plMethod?: string;
    __plUrl?: string;
  }
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function open(
    this: PatchedXHR,
    method: string,
    url: string | URL,
    asyncFlag = true,
    username?: string | null,
    password?: string | null,
  ) {
    this.__plMethod = method;
    let rawUrl = typeof url === 'string' ? url : url.href;
    try {
      const parsed = new URL(rawUrl, globalThis.location?.href || 'https://pureluker.local/');
      const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
      if (sameOrigin) {
        const rewrittenStatic = rewriteStaticUrlIfNeeded(parsed);
        if (rewrittenStatic) rawUrl = rewrittenStatic;
      }
    } catch {
      // keep rawUrl
    }
    this.__plUrl = rawUrl;
    return origOpen.call(this, method, rawUrl, Boolean(asyncFlag), username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.send = function send(
    this: PatchedXHR,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    try {
      const parsed = new URL(
        this.__plUrl || '/',
        globalThis.location?.href || 'https://pureluker.local/',
      );
      const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
      if (sameOrigin) {
        const apiPath = normalizeApiPath(parsed.pathname);
        if (canHandlePath(apiPath)) {
          const canonicalUrl = `${parsed.origin}${apiPath}${parsed.search}`;
          const method = (this.__plMethod || 'GET').toUpperCase();
          const reqInit: RequestInit = { method };
          if (method !== 'GET' && method !== 'HEAD' && body != null && !(body instanceof Document)) {
            reqInit.body = body;
          }
          Promise.resolve(dispatchApiRequest(apiPath, parsed.search, new Request(canonicalUrl, reqInit)))
            .then(async (res: Response) => {
              const text = await res.text();
              Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
              Object.defineProperty(this, 'status', { value: res.status, configurable: true });
              Object.defineProperty(this, 'responseText', { value: text, configurable: true });
              Object.defineProperty(this, 'response', { value: text, configurable: true });
              this.onreadystatechange?.(new Event('readystatechange'));
              this.onload?.(new ProgressEvent('load'));
            })
            .catch(() => {
              this.onerror?.(new ProgressEvent('error'));
            });
          return;
        }
      }
    } catch {
      // Fallback to native XHR
    }
    return origSend.call(this, body);
  };
}

// Virtual WebSocket shim for Luker's local ws-delivery channel when not connected to a native backend
const NativeWebSocket = globalThis.WebSocket;
if (typeof NativeWebSocket === 'function') {
  class PureLukerVirtualWebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readyState = 0;
    bufferedAmount = 0;
    extensions = '';
    protocol = '';
    binaryType: BinaryType = 'blob';
    url: string;
    onopen: ((ev: Event) => unknown) | null = null;
    onmessage: ((ev: MessageEvent) => unknown) | null = null;
    onerror: ((ev: Event) => unknown) | null = null;
    onclose: ((ev: CloseEvent) => unknown) | null = null;

    constructor(url: string, protocols?: string | string[]) {
      super();
      this.url = url;
      this.protocol = Array.isArray(protocols) ? (protocols[0] || '') : (protocols || '');
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        const ev = new Event('open');
        this.onopen?.(ev);
        this.dispatchEvent(ev);
      });
    }

    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      if (typeof data === 'string') {
        try {
          const parsed = JSON.parse(data);
          if (parsed?.type === 'ping') {
            queueMicrotask(() => {
              const ev = new MessageEvent('message', { data: JSON.stringify({ type: 'pong', ts: Date.now() }) });
              this.onmessage?.(ev);
              this.dispatchEvent(ev);
            });
          }
        } catch {}
      }
    }

    close(code = 1000, reason = ''): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      const ev = new CloseEvent('close', { code, reason, wasClean: true });
      this.onclose?.(ev);
      this.dispatchEvent(ev);
    }
  }

  const PatchedWebSocket = function (url: string | URL, protocols?: string | string[]) {
    const urlStr = typeof url === 'string' ? url : url.toString();
    const protoList = Array.isArray(protocols) ? protocols : protocols ? [protocols] : [];
    const isLukerTicket = protoList.some((p) => String(p).startsWith('luker-ws-ticket.'));
    const isLocalWs = urlStr.includes('/ws/delivery') || urlStr.includes('/api/ws') || isLukerTicket;
    if (isLocalWs && transportState.mode !== 'native') {
      return new PureLukerVirtualWebSocket(urlStr, protocols);
    }
    return protocols !== undefined ? new NativeWebSocket(url, protocols) : new NativeWebSocket(url);
  } as unknown as typeof WebSocket;

  PatchedWebSocket.prototype = NativeWebSocket.prototype;
  Object.defineProperties(PatchedWebSocket, {
    CONNECTING: { value: 0 },
    OPEN: { value: 1 },
    CLOSING: { value: 2 },
    CLOSED: { value: 3 },
  });
  globalThis.WebSocket = PatchedWebSocket;
}

if (typeof document !== 'undefined') {
  const bootUi = () => {
    installDynamicBranding();
    installTransportUi(transportState, remoteClient, nativeClient, bridgeClient);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootUi, { once: true });
  } else {
    bootUi();
  }
}
