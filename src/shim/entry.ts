import { createVirtualApp, canHandlePath } from './router.js';
import { GenerationClient } from './generation-client.js';
import { GenerationTransportState } from './transport-state.js';
import { RemoteBackendClient } from './remote-backend-client.js';
import { NativeBackendClient } from './native-backend-client.js';
import { installTransportUi } from './transport-ui.js';
import { installGlobalSmartFetch } from './smart-fetch.js';
import { installMultiWebViewGlue } from './multi-webview.js';
import { installDynamicBranding } from './branding.js';
import { createStore } from './store.js';
import { createHostSyncApi } from './host-sync.js';
import { createWebPlatformApi } from './web-platform.js';
import {
  createHostController,
  resolveAssetBaseUrl,
  resolveHostMode,
  resolveJustBashUrl,
  resolveTiktokenUrl,
} from './host-mode.js';

declare const __PURELUKER_TARGET_ID__: string | undefined;
declare const __PURELUKER_TARGET_DB_NAME__: string | undefined;
declare const __PURELUKER_VERSION__: string | undefined;
declare const __PURELUKER_BUILTIN_EXTENSIONS__:
  | Array<{ name: string; manifest: Record<string, unknown> | null }>
  | undefined;

const g = globalThis as Record<string, unknown>;
const currentScriptSrc =
  typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null)?.src : null;
const ASSET_BASE_URL = resolveAssetBaseUrl(currentScriptSrc, globalThis.location?.href || '');
const JUST_BASH_URL = resolveJustBashUrl(
  typeof g.__PURELUKER_JUST_BASH_URL__ === 'string' ? g.__PURELUKER_JUST_BASH_URL__ : null,
  ASSET_BASE_URL,
);
const TIKTOKEN_URL = resolveTiktokenUrl(
  typeof g.__PURELUKER_TIKTOKEN_URL__ === 'string' ? g.__PURELUKER_TIKTOKEN_URL__ : null,
  ASSET_BASE_URL,
);
const TARGET_ID = (typeof __PURELUKER_TARGET_ID__ !== 'undefined' && __PURELUKER_TARGET_ID__) || 'luker';
const TARGET_DB_NAME =
  (typeof g.__PURELUKER_DB_NAME__ === 'string' && g.__PURELUKER_DB_NAME__) ||
  (typeof __PURELUKER_TARGET_DB_NAME__ !== 'undefined' && __PURELUKER_TARGET_DB_NAME__) ||
  'pureluker_v1';

g.__PURELUKER_TARGET_ID__ = TARGET_ID;
g.__PURELUKER_DB_NAME__ = TARGET_DB_NAME;
g.__PURELUKER_ASSET_BASE__ = ASSET_BASE_URL;
g.__PURELUKER_JUST_BASH_URL__ = JUST_BASH_URL;
g.__PURELUKER_TIKTOKEN_URL__ = TIKTOKEN_URL;

const storageLike = typeof localStorage !== 'undefined' ? localStorage : null;
const rawNativeFetch = globalThis.fetch.bind(globalThis);
const syncStore = createStore(TARGET_DB_NAME);
const hostSync = createHostSyncApi({
  store: syncStore,
  nativeFetch: rawNativeFetch,
  targetId: TARGET_ID,
  dbName: TARGET_DB_NAME,
});
const HOST_MODE = resolveHostMode(globalThis.location?.search || '', storageLike, 'pure');
const webPlatform = createWebPlatformApi();
const hostController = {
  ...createHostController({
    mode: HOST_MODE,
    assetBase: ASSET_BASE_URL,
    justBashUrl: JUST_BASH_URL,
    tiktokenUrl: TIKTOKEN_URL,
    storage: storageLike,
    reload: () => globalThis.location?.reload(),
    getHref: () => globalThis.location?.href || '',
    replaceUrl: (nextUrl) => globalThis.history?.replaceState?.(null, '', nextUrl),
  }),
  sync: hostSync,
  platform: webPlatform,
};
g.__PURELUKER_HOST__ = hostController;
installMultiWebViewGlue();

function detectBasePath(): string {
  try {
    if ((globalThis as Record<string, unknown>).__PL_SINGLEFILE_VFS__) {
      return '/';
    }
    if (globalThis.location?.protocol === 'file:') {
      return '/';
    }
    if (currentScriptSrc) {
      const u = new URL(currentScriptSrc);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.pathname.replace(/[^/]*$/, '');
      }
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
g.__PURELUKER_BASE_PATH__ = BASE_PATH;

// In parasitic host mode, leave fetch / XHR / WebSocket completely untouched for 100% native behavior.
if (HOST_MODE !== 'host') {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const transportState = new GenerationTransportState({ restorePersisted: true });
  const remoteClient = new RemoteBackendClient(nativeFetch, transportState);
  const nativeClient = new NativeBackendClient(nativeFetch, transportState);
  const generationClient = new GenerationClient({
    directFetch: nativeFetch,
    transportState,
    remoteClient,
    onStreamStart: () => { void webPlatform.acquireWakeLock(); },
    onStreamEnd: () => { void webPlatform.releaseWakeLock(); },
  });
  const appVersion = typeof __PURELUKER_VERSION__ !== 'undefined' ? __PURELUKER_VERSION__ : '0.0.1';
  const app = createVirtualApp({
    store: syncStore,
    generation: generationClient,
    transportState,
    builtinExtensions:
      typeof __PURELUKER_BUILTIN_EXTENSIONS__ !== 'undefined' ? __PURELUKER_BUILTIN_EXTENSIONS__ : [],
    versionInfo: {
      pkgVersion: appVersion,
      agent: `${TARGET_ID === 'sillytavern' ? 'PureTavern' : 'PureLuker'}:${appVersion}:static`,
      gitBranch: 'pureluker',
      gitRevision: 'hono-browser-shim',
      isLatest: true,
    },
  });

const STATIC_ROOT_RE =
  /^\/(?:scripts|lib|css|img|webfonts|locales|presets|sounds|assets|data|default-user|docs)\/|^\/(?:lib\.core\.bundle\.js|lib\.optional\.bundle\.js|codemirror\.bundle\.js|script\.js|lib\.js|init\.js|style\.css)$/;

function normalizeApiPath(pathname: string): string {
  if (globalThis.location?.protocol === 'file:') {
    const fileDir = (globalThis.location.pathname || '').replace(/[^/]*$/, '');
    if (fileDir && fileDir !== '/' && pathname.startsWith(fileDir)) {
      return '/' + pathname.slice(fileDir.length);
    }
  }
  if (BASE_PATH !== '/' && pathname.startsWith(BASE_PATH)) {
    return '/' + pathname.slice(BASE_PATH.length);
  }
  return pathname;
}

function isSameOriginUrl(parsed: URL): boolean {
  if (!globalThis.location) return true;
  if (globalThis.location.protocol === 'file:' && parsed.protocol === 'file:') return true;
  return parsed.origin === globalThis.location.origin;
}

function resolveCanonicalOrigin(parsed: URL): string {
  return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    ? parsed.origin
    : 'https://pureluker.local';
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
  if (apiPath === '/api/pureluker/capabilities') {
    return app.fetch(req);
  }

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

g.__PURELUKER_APP__ = app;
g.__PURELUKER_TRANSPORT__ = {
  state: transportState,
  remote: remoteClient,
  native: nativeClient,
};
g.__PURELUKER_SHIM__ = {
  version: typeof __PURELUKER_VERSION__ !== 'undefined' ? __PURELUKER_VERSION__ : 'dev',
  targetId: TARGET_ID,
  dbName: TARGET_DB_NAME,
  basePath: BASE_PATH,
  assetBase: ASSET_BASE_URL,
  justBashUrl: JUST_BASH_URL,
  host: hostController,
  sync: hostSync,
  app,
  transportState,
  remoteClient,
  nativeClient,
};

globalThis.fetch = async function pureLukerFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const urlStr =
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    const parsed = new URL(urlStr, globalThis.location?.href || 'https://pureluker.local/');
    const sameOrigin = isSameOriginUrl(parsed);
    if (sameOrigin) {
      const apiPath = normalizeApiPath(parsed.pathname);
      if (canHandlePath(apiPath)) {
        const canonicalUrl = `${resolveCanonicalOrigin(parsed)}${apiPath}${parsed.search}`;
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
    __plHeaders?: Record<string, string>;
  }
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.setRequestHeader = function setRequestHeader(
    this: PatchedXHR,
    name: string,
    value: string,
  ) {
    if (!this.__plHeaders) this.__plHeaders = {};
    this.__plHeaders[name] = value;
    return origSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.open = function open(
    this: PatchedXHR,
    method: string,
    url: string | URL,
    asyncFlag = true,
    username?: string | null,
    password?: string | null,
  ) {
    this.__plMethod = method;
    this.__plHeaders = {};
    let rawUrl = typeof url === 'string' ? url : url.href;
    try {
      const parsed = new URL(rawUrl, globalThis.location?.href || 'https://pureluker.local/');
      const sameOrigin = isSameOriginUrl(parsed);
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
      const sameOrigin = isSameOriginUrl(parsed);
      if (sameOrigin) {
        const apiPath = normalizeApiPath(parsed.pathname);
        if (canHandlePath(apiPath)) {
          const canonicalUrl = `${resolveCanonicalOrigin(parsed)}${apiPath}${parsed.search}`;
          const method = (this.__plMethod || 'GET').toUpperCase();
          const reqInit: RequestInit = { method, headers: this.__plHeaders || {} };
          if (method !== 'GET' && method !== 'HEAD' && body != null && !(body instanceof Document)) {
            reqInit.body = body;
          }
          Promise.resolve(dispatchApiRequest(apiPath, parsed.search, new Request(canonicalUrl, reqInit)))
            .then(async (res: Response) => {
              const rType = this.responseType || '';
              let payload: unknown;
              let responseText = '';
              if (rType === 'arraybuffer') {
                payload = await res.arrayBuffer();
              } else if (rType === 'blob') {
                payload = await res.blob();
              } else if (rType === 'json') {
                const txt = await res.text();
                responseText = txt;
                try { payload = JSON.parse(txt); } catch { payload = null; }
              } else {
                const txt = await res.text();
                responseText = txt;
                payload = txt;
              }
              Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
              Object.defineProperty(this, 'status', { value: res.status, configurable: true });
              if (rType === '' || rType === 'text') {
                Object.defineProperty(this, 'responseText', { value: responseText, configurable: true });
              }
              Object.defineProperty(this, 'response', { value: payload, configurable: true });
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
    installGlobalSmartFetch();
    installTransportUi(transportState, remoteClient, nativeClient);
    void webPlatform.requestPersistentStorage();
    void webPlatform.registerOfflineServiceWorker();
    const launchQueue = (globalThis as any).launchQueue;
    if (launchQueue && typeof launchQueue.setConsumer === 'function') {
      launchQueue.setConsumer(async (launchParams: { files?: Array<{ getFile: () => Promise<File> }> }) => {
        if (!launchParams?.files?.length) return;
        const files: File[] = [];
        for (const handle of launchParams.files) {
          try { files.push(await handle.getFile()); } catch {}
        }
        if (files.length > 0) {
          globalThis.dispatchEvent(new CustomEvent('pureluker:launch-files', { detail: { files } }));
        }
      });
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootUi, { once: true });
  } else {
    bootUi();
  }
}
}
