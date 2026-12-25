import { GenerationTransportState } from './transport-state.js';
import { RemoteBackendClient } from './remote-backend-client.js';
import { NativeBackendClient } from './native-backend-client.js';
import { installTransportUi } from './transport-ui.js';
import { installGlobalSmartFetch, smartFetchResponse } from './smart-fetch.js';
import { installMultiWebViewGlue } from './multi-webview.js';
import { installDynamicBranding } from './branding.js';
import { createHostSyncApi, type VfsSyncHandle } from './host-sync.js';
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

interface BootedBackendLike {
  handleRequest: (req: Request) => Promise<Response>;
  vfs: VfsSyncHandle;
  flush: () => Promise<void>;
  targetId: string;
}

const g = globalThis as Record<string, unknown>;
g.JS_SHA256_NO_NODE_JS = true;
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
  'pureluker';

g.__PURELUKER_TARGET_ID__ = TARGET_ID;
g.__PURELUKER_DB_NAME__ = TARGET_DB_NAME;
g.__PURELUKER_ASSET_BASE__ = ASSET_BASE_URL;
g.__PURELUKER_JUST_BASH_URL__ = JUST_BASH_URL;
g.__PURELUKER_TIKTOKEN_URL__ = TIKTOKEN_URL;

const storageLike = typeof localStorage !== 'undefined' ? localStorage : null;
const rawNativeFetch = globalThis.fetch.bind(globalThis);
const HOST_MODE = resolveHostMode(globalThis.location?.search || '', storageLike, 'pure');
const webPlatform = createWebPlatformApi();

function detectBasePath(): string {
  try {
    if (g.__PL_SINGLEFILE_VFS__) return '/';
    if (globalThis.location?.protocol === 'file:') return '/';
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
  } catch {}
  return '/';
}

const BASE_PATH = detectBasePath();
g.__PURELUKER_BASE_PATH__ = BASE_PATH;

let backendPromise: Promise<BootedBackendLike> | null = null;

function resolveBackendUrl(filename: string): string {
  const resolveImport = g.__PL_RESOLVE_IMPORT__ as ((spec: string) => string) | undefined;
  if (typeof resolveImport === 'function') {
    return resolveImport(`./${filename}`);
  }
  return new URL(filename, ASSET_BASE_URL).href;
}

function getBackend(): Promise<BootedBackendLike> {
  if (!backendPromise) {
    backendPromise = (async () => {
      const backendUrl = resolveBackendUrl('pureluker-backend.js');
      const overlayUrl = g.__PL_SINGLEFILE_VFS__
        ? './pureluker-overlay.json'
        : new URL('pureluker-overlay.json', ASSET_BASE_URL).href;
      const [mod, overlayRes] = await Promise.all([
        import(/* @vite-ignore */ backendUrl),
        rawNativeFetch(overlayUrl),
      ]);
      if (!overlayRes.ok) {
        throw new Error(`Failed to load pureluker-overlay.json (HTTP ${overlayRes.status})`);
      }
      const overlayJson = (await overlayRes.json()) as { files?: Record<string, string> } | Record<string, string>;
      const overlayFiles =
        overlayJson && typeof (overlayJson as { files?: unknown }).files === 'object'
          ? (overlayJson as { files: Record<string, string> }).files
          : (overlayJson as Record<string, string>);
      const boot = mod.bootBackend || mod.bootLukerBackend || mod.bootSillyTavernBackend;
      if (typeof boot !== 'function') {
        throw new Error('pureluker-backend.js missing bootBackend export');
      }
      return await boot({ dbName: TARGET_DB_NAME, overlayFiles });
    })();
  }
  return backendPromise;
}

const hostSync = createHostSyncApi({
  getVfs: async () => (await getBackend()).vfs,
  localFetch: async (req) => (await getBackend()).handleRequest(req),
  nativeFetch: rawNativeFetch,
  targetId: TARGET_ID,
  dbName: TARGET_DB_NAME,
});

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

// In parasitic host mode, leave fetch / XHR / WebSocket untouched for 100% native behavior.
if (HOST_MODE !== 'host') {
  const nativeFetch = rawNativeFetch;
  const transportState = new GenerationTransportState({ restorePersisted: true });
  const remoteClient = new RemoteBackendClient(nativeFetch, transportState);
  const nativeClient = new NativeBackendClient(nativeFetch, transportState);
  const appVersion = typeof __PURELUKER_VERSION__ !== 'undefined' ? __PURELUKER_VERSION__ : '0.0.1';

  // Wire upstream backend's outbound node-fetch to remote PT/PL v1 proxy or unified smartFetch
  // (Tauri / HarmonyOS / VS Code loopback proxy / external CORS extension bridge / stateless proxy / direct).
  g.__PURELUKER_OUTBOUND_FETCH__ = async (url: string, init?: RequestInit): Promise<Response> => {
    void webPlatform.acquireWakeLock();
    try {
      const targetUrl = String(url);
      const method = (init?.method || 'GET').toUpperCase();
      const plainHeaders: Record<string, string> = {};
      if (init?.headers) {
        new Headers(init.headers).forEach((v, k) => { plainHeaders[k] = v; });
      }
      if (transportState.mode === 'remote' && transportState.getConnectedRemote()) {
        let bodyStr: string | null = null;
        if (method !== 'GET' && method !== 'HEAD' && init?.body != null) {
          if (typeof init.body === 'string') bodyStr = init.body;
          else if (init.body instanceof URLSearchParams) bodyStr = init.body.toString();
          else if (init.body instanceof Uint8Array) bodyStr = new TextDecoder().decode(init.body);
          else if (init.body instanceof ArrayBuffer) bodyStr = new TextDecoder().decode(new Uint8Array(init.body));
          else bodyStr = String(init.body);
        }
        return await remoteClient.sendProxy(targetUrl, {
          method: method === 'GET' ? 'GET' : 'POST',
          headers: plainHeaders,
          body: bodyStr,
          signal: init?.signal ?? undefined,
        });
      }
      let body: string | Uint8Array | undefined;
      if (method !== 'GET' && method !== 'HEAD' && init?.body != null) {
        if (typeof init.body === 'string') body = init.body;
        else if (init.body instanceof Uint8Array) body = init.body;
        else if (init.body instanceof ArrayBuffer) body = new Uint8Array(init.body);
        else if (typeof Blob !== 'undefined' && init.body instanceof Blob) body = new Uint8Array(await init.body.arrayBuffer());
        else if (init.body instanceof URLSearchParams) body = init.body.toString();
        else body = String(init.body);
      }
      return await smartFetchResponse(targetUrl, { method, headers: plainHeaders, body, signal: init?.signal ?? undefined });
    } finally {
      void webPlatform.releaseWakeLock();
    }
  };

  // Start booting the real upstream backend immediately in parallel with frontend scripts
  void getBackend().catch((err) => {
    console.error('[PureLuker] Failed to boot in-browser upstream backend:', err);
  });

  const STATIC_ROOT_RE =
    /^\/(?:scripts|lib|css|img|webfonts|locales|presets|sounds|assets|data|default-user|docs)\/|^\/(?:lib\.core\.bundle\.js|lib\.optional\.bundle\.js|codemirror\.bundle\.js|script\.js|lib\.js|init\.js|style\.css|pureluker-backend\.js|pureluker-overlay\.json)$/;

  const BACKEND_API_RE =
    /^\/(?:api\/|csrf-token$|version$|thumbnail$|proxy(?:\/|$)|user\/|characters\/|User(?:%20| )Avatars\/|backgrounds\/|chats\/|worlds\/|scripts\/extensions\/third-party\/)/;

  function canHandlePath(pathname: string): boolean {
    return BACKEND_API_RE.test(pathname);
  }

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

  function buildCapabilitiesResponse(): Response {
    return new Response(
      JSON.stringify({
        runtime: 'pureluker-upstream-browser-runtime',
        version: appVersion,
        targetId: TARGET_ID,
        mode: transportState.mode,
        storage: 'vfs-indexeddb',
        capabilities: {
          upstreamBackendDirect: true,
          directCorsGeneration: true,
          remoteProxy: true,
          nativeBackend: true,
          multiWebView: true,
          serverGitExtensions: false,
          serverChildProcess: false,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  async function dispatchApiRequest(
    apiPath: string,
    search: string,
    req: Request,
    fallbackNative?: () => Promise<Response>,
  ): Promise<Response> {
    if (apiPath === '/api/pureluker/capabilities') {
      return buildCapabilitiesResponse();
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

    const backend = await getBackend();
    const res = await backend.handleRequest(req);
    // For non-/api/ GET media/static requests (e.g. /backgrounds/__transparent.png),
    // fall back to static host / singlefile VFS when not present in writable VFS.
    if (
      res.status === 404 &&
      req.method === 'GET' &&
      !apiPath.startsWith('/api/') &&
      apiPath !== '/csrf-token' &&
      apiPath !== '/version' &&
      fallbackNative
    ) {
      return fallbackNative();
    }
    return res;
  }

  g.__PURELUKER_BACKEND__ = { getBackend };
  g.__PURELUKER_TRANSPORT__ = {
    state: transportState,
    remote: remoteClient,
    native: nativeClient,
  };
  g.__PURELUKER_SHIM__ = {
    version: appVersion,
    targetId: TARGET_ID,
    dbName: TARGET_DB_NAME,
    basePath: BASE_PATH,
    assetBase: ASSET_BASE_URL,
    justBashUrl: JUST_BASH_URL,
    host: hostController,
    sync: hostSync,
    getBackend,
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
      if (isSameOriginUrl(parsed)) {
        const apiPath = normalizeApiPath(parsed.pathname);
        if (canHandlePath(apiPath)) {
          const canonicalUrl = `${resolveCanonicalOrigin(parsed)}${apiPath}${parsed.search}`;
          const req =
            input instanceof Request
              ? new Request(canonicalUrl, input)
              : new Request(canonicalUrl, init);
          const rewritten = rewriteStaticUrlIfNeeded(parsed);
          return await dispatchApiRequest(apiPath, parsed.search, req, () =>
            nativeFetch(rewritten || input, init),
          );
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
        if (isSameOriginUrl(parsed)) {
          const rewrittenStatic = rewriteStaticUrlIfNeeded(parsed);
          if (rewrittenStatic) rawUrl = rewrittenStatic;
        }
      } catch {}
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
        if (isSameOriginUrl(parsed)) {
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
      } catch {}
      return origSend.call(this, body);
    };
  }

  // Virtual WebSocket for local Luker delivery tickets when not connected to a native backend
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

  // Resolve dynamic VFS media <img src="/thumbnail?..."> / "/characters/..." to blob: URLs
  function installVfsMediaObserver(): void {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const blobCache = new Map<string, string>();
    const VFS_MEDIA_RE = /^\/(?:thumbnail(?:\?|$)|characters\/|User(?:%20| )Avatars\/|user\/)/;
    const resolveImg = (img: HTMLImageElement) => {
      const rawSrc = img.getAttribute('src');
      if (!rawSrc || rawSrc.startsWith('blob:') || rawSrc.startsWith('data:')) return;
      try {
        const parsed = new URL(rawSrc, globalThis.location?.href || 'https://pureluker.local/');
        if (!isSameOriginUrl(parsed)) return;
        const apiPath = normalizeApiPath(parsed.pathname);
        const key = `${apiPath}${parsed.search}`;
        if (!VFS_MEDIA_RE.test(key)) return;
        const cached = blobCache.get(key);
        if (cached) {
          img.src = cached;
          return;
        }
        void dispatchApiRequest(apiPath, parsed.search, new Request(`https://pureluker.local${key}`))
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            blobCache.set(key, url);
            img.src = url;
          })
          .catch(() => {});
      } catch {}
    };
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes' && m.target instanceof HTMLImageElement) {
          resolveImg(m.target);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((node) => {
            if (node instanceof HTMLImageElement) resolveImg(node);
            else if (node instanceof Element) node.querySelectorAll('img').forEach(resolveImg);
          });
        }
      }
    });
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
  }

  if (typeof document !== 'undefined') {
    const bootUi = () => {
      installDynamicBranding();
      installGlobalSmartFetch();
      installTransportUi(transportState, remoteClient, nativeClient);
      installVfsMediaObserver();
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
