import { GenerationTransportState } from './transport-state.js';
import { RemoteBackendClient } from './remote-backend-client.js';
import { NativeBackendClient } from './native-backend-client.js';
import { installTransportUi } from './transport-ui.js';
import { installHostControlCenter, type HostEngineId } from './host-control-center.js';
import { showVaultUnlockModal, showBootErrorFallback, installIdleAutoLock, applyShellRuntimePreferences } from './shell-overlays.js';
import {
  installGlobalSmartFetch,
  smartFetchResponse,
  detectActiveCorsTransport,
  setRemoteProxyTransport,
} from './smart-fetch.js';
import { installMultiWebViewGlue } from './multi-webview.js';
import { installDynamicBranding } from './branding.js';
import { augmentWhatsNewPayload, installUpdateCenterAdapter } from './update-center-adapter.js';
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
// LAN HTTP origins lack crypto.randomUUID while keeping getRandomValues; polyfill safely for upstream/extensions.
if (
  typeof globalThis.crypto === 'object' &&
  globalThis.crypto &&
  typeof globalThis.crypto.randomUUID !== 'function' &&
  typeof globalThis.crypto.getRandomValues === 'function'
) {
  try {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value(): `${string}-${string}-${string}-${string}-${string}` {
        const b = new Uint8Array(16);
        globalThis.crypto.getRandomValues(b);
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const hex = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
      },
    });
  } catch {
    // ignore non-configurable host crypto objects
  }
}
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
      // Check Safe Mode flag from URL (?safe_mode=1) or Tauri unified shell state
      try {
        const sp = new URLSearchParams(globalThis.location?.search || '');
        if (sp.get('safe_mode') === '1') {
          g.__PURELUKER_SAFE_MODE__ = true;
        }
        const tauriInvoke =
          typeof (g as any).__TAURI_INTERNALS__?.invoke === 'function'
            ? (g as any).__TAURI_INTERNALS__.invoke.bind((g as any).__TAURI_INTERNALS__)
            : typeof (g as any).__TAURI__?.core?.invoke === 'function'
              ? (g as any).__TAURI__.core.invoke.bind((g as any).__TAURI__.core)
              : null;
        if (tauriInvoke) {
          const snap = await Promise.race([
            tauriInvoke('desktop_shell_get_state'),
            new Promise<null>((r) => setTimeout(() => r(null), 800)),
          ]).catch(() => null);
          if (snap?.safe_mode) {
            g.__PURELUKER_SAFE_MODE__ = true;
          }
          if (snap) {
            applyShellRuntimePreferences(snap, tauriInvoke, webPlatform);
          }
        }
      } catch {}
      const booted = await boot({
        dbName: TARGET_DB_NAME,
        overlayFiles,
        onVaultLocked: async ({ unlock, wipe }: { unlock: (p: string) => Promise<boolean>; wipe: () => Promise<void> }) => {
          await showVaultUnlockModal(unlock, wipe);
        },
      });
      installIdleAutoLock(async () => {
        try {
          const v = booted.vfs as any;
          if (typeof v?.getVaultStatus === 'function' && v.getVaultStatus() === 'unlocked') {
            await v.lockVault?.();
            globalThis.location?.reload();
          }
        } catch {}
      });
      return booted;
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

  const toBase64 = (bytes: Uint8Array): string => {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  };

  setRemoteProxyTransport({
    isActive: () => transportState.mode === 'remote' && Boolean(transportState.getConnectedRemote()),
    fetchResponse: async (targetUrl, init) => {
      const method = (init.method || 'GET').toUpperCase();
      const bodyStr = typeof init.body === 'string' ? init.body : null;
      const bodyBase64 = init.body instanceof Uint8Array ? toBase64(init.body) : undefined;
      return await remoteClient.sendProxy(targetUrl, {
        method,
        headers: init.headers,
        body: method === 'GET' || method === 'HEAD' ? null : bodyStr,
        ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
        signal: init.signal,
      });
    },
  });
  transportState.subscribe(() => installGlobalSmartFetch());
  installGlobalSmartFetch();

  // Wire upstream backend's outbound node-fetch to unified smartFetchResponse
  // (Tauri / HarmonyOS / VS Code loopback proxy / PT-PL v1 remote / extension CORS bridge / stateless proxy / direct).
  g.__PURELUKER_OUTBOUND_FETCH__ = async (url: string, init?: RequestInit): Promise<Response> => {
    void webPlatform.acquireWakeLock();
    try {
      const targetUrl = String(url);
      const method = (init?.method || 'GET').toUpperCase();
      const plainHeaders: Record<string, string> = {};
      if (init?.headers) {
        new Headers(init.headers).forEach((v, k) => { plainHeaders[k] = v; });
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
    showBootErrorFallback(err);
  });

  const STATIC_ROOT_RE =
    /^\/(?:scripts|lib|css|img|webfonts|locales|presets|sounds|assets|data|default-user|docs)\/|^\/(?:lib\.core\.bundle\.js|lib\.optional\.bundle\.js|codemirror\.bundle\.js|script\.js|lib\.js|init\.js|style\.css|pureluker-backend\.js|pureluker-overlay\.json)$/;

  const BACKEND_API_RE =
    /^\/(?:api\/|csrf-token$|version$|thumbnail$|proxy(?:\/|$)|cors(?:\/|$)|user\/|characters\/|User(?:%20| )Avatars\/|backgrounds\/|chats\/|worlds\/|scripts\/extensions\/third-party\/)/;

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
    get activeEngine() { return resolveRuntimeActiveEngine(); },
    switchEngine,
    openHostControlCenter: (tab?: 'engine' | 'backend' | 'security' | 'diagnostics') => hostControlCenterHandle?.open(tab),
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
    // Only fall back to static host for host-bundled static directories (backgrounds & third-party extensions),
    // never bounce user-data VFS routes (/user/, /User Avatars/, /thumbnail, /characters/, /chats/, /worlds/)
    // back to the static CDN where they produce bogus root-level 404s.
    const isStaticFallbackCandidate =
      apiPath.startsWith('/backgrounds/') || apiPath.startsWith('/scripts/extensions/third-party/');
    if (
      res.status === 404 &&
      req.method === 'GET' &&
      isStaticFallbackCandidate &&
      fallbackNative
    ) {
      return fallbackNative();
    }
    if (apiPath === '/api/users/whats-new' && req.method === 'GET' && res.ok) {
      try {
        const raw = await res.clone().json();
        const locale = new URLSearchParams(search).get('locale') || undefined;
        const patched = augmentWhatsNewPayload(raw, { plVersion: appVersion, locale });
        const headers = new Headers(res.headers);
        headers.set('Content-Type', 'application/json; charset=utf-8');
        return new Response(JSON.stringify(patched), { status: res.status, headers });
      } catch {
        return res;
      }
    }
    return res;
  }

  g.__PURELUKER_DETECT_CORS__ = () => detectActiveCorsTransport();
  g.__PURELUKER_BACKEND__ = { getBackend };
  g.__PURELUKER_TRANSPORT__ = {
    state: transportState,
    remote: remoteClient,
    native: nativeClient,
  };

function resolveRuntimeActiveEngine(): HostEngineId {
  try {
    const pathname = globalThis.location?.pathname || '';
    const m = pathname.match(/\/__engine\/(luker|sillytavern)(?:\/|$)/i);
    if (m) return m[1].toLowerCase() as HostEngineId;
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker.active_engine') : null;
    if (saved === 'luker' || saved === 'sillytavern') return saved;
  } catch {}
  return TARGET_ID === 'sillytavern' ? 'sillytavern' : 'luker';
}

async function switchEngine(
  nextEngine: HostEngineId,
  onProgress?: (pct: number, msg: string) => void,
): Promise<void> {
  const target: HostEngineId = nextEngine === 'sillytavern' ? 'sillytavern' : 'luker';
  onProgress?.(10, `Flushing VFS & snapshotting engine slot -> ${target}`);
  try {
    const backend = await getBackend();
    await backend.handleRequest(
      new Request('http://pureluker.local/api/pureluker/engine-slot/prepare-switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ to: target }),
      }),
    );
    await backend.flush();
  } catch {}

  try {
    localStorage.setItem('pureluker.active_engine', target);
  } catch {}

  // 1. Single-File HTML dual-engine archive reload
  if (g.__PL_SINGLEFILE_VFS__) {
    onProgress?.(100, `Reloading Single-File archive for ${target}`);
    globalThis.location.reload();
    return;
  }

  // 2. Tauri Desktop / Mobile native shell hot-switch
  const tauriInvoke =
    typeof (g as any).__TAURI_INTERNALS__?.invoke === 'function'
      ? (g as any).__TAURI_INTERNALS__.invoke.bind((g as any).__TAURI_INTERNALS__)
      : typeof (g as any).__TAURI__?.core?.invoke === 'function'
        ? (g as any).__TAURI__.core.invoke.bind((g as any).__TAURI__.core)
        : null;
  if (tauriInvoke) {
    onProgress?.(70, `Flipping Tauri shell_server manifest -> ${target}`);
    await tauriInvoke('desktop_shell_switch_engine', { engine: target });
    onProgress?.(100, 'Reloading');
    globalThis.location.replace('/');
    return;
  }

  // 3. LAN / CLI local shell HTTP endpoint (/__pureluker_engine)
  try {
    const httpRes = await rawNativeFetch('/__pureluker_engine', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ engine: target }),
    });
    if (httpRes.ok) {
      onProgress?.(100, 'Reloading via host server');
      globalThis.location.replace('/');
      return;
    }
  } catch {}

  // 4. Web / PWA Service Worker lazy prefetch + route table flip
  const swCtrl = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null;
  if (swCtrl) {
    onProgress?.(40, `Prefetching ${target} engine manifest & runtime`);
    try {
      await Promise.all([
        rawNativeFetch(`./engines/${target}/manifest.json`),
        rawNativeFetch(`./engines/${target}/backend.js`),
        rawNativeFetch(`./engines/${target}/overlay.json`),
      ]);
    } catch {}
    onProgress?.(85, `Switching Service Worker route table -> ${target}`);
    await new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(), 2500);
      ch.port1.onmessage = () => {
        clearTimeout(timer);
        resolve();
      };
      swCtrl.postMessage({ type: 'SWITCH_ENGINE', engine: target }, [ch.port2]);
    });
    onProgress?.(100, 'Reloading');
    globalThis.location.replace('/');
    return;
  }

  // 5. No-SW same-origin prefix fallback (HTTP LAN IP / Private mode)
  onProgress?.(100, `Switching via same-origin fallback /__engine/${target}/`);
  globalThis.location.replace(`/__engine/${target}/`);
}

let hostControlCenterHandle: ReturnType<typeof installHostControlCenter> = null;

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
    let parsed: URL | null = null;
    try {
      parsed = new URL(urlStr, globalThis.location?.href || 'https://pureluker.local/');
    } catch {
      parsed = null;
    }

    if (parsed && isSameOriginUrl(parsed)) {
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
    return nativeFetch(input, init);
  };

  if (typeof XMLHttpRequest !== 'undefined') {
    interface PatchedXHR extends XMLHttpRequest {
      __plMethod?: string;
      __plUrl?: string;
      __plHeaders?: Record<string, string>;
      __plResHeaders?: Headers;
    }
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origGetHeader = XMLHttpRequest.prototype.getResponseHeader;
    const origGetAllHeaders = XMLHttpRequest.prototype.getAllResponseHeaders;

    XMLHttpRequest.prototype.getResponseHeader = function getResponseHeader(this: PatchedXHR, name: string): string | null {
      if (this.__plResHeaders) return this.__plResHeaders.get(name);
      return origGetHeader.call(this, name);
    };

    XMLHttpRequest.prototype.getAllResponseHeaders = function getAllResponseHeaders(this: PatchedXHR): string {
      if (this.__plResHeaders) {
        const lines: string[] = [];
        this.__plResHeaders.forEach((v, k) => lines.push(`${k}: ${v}`));
        return lines.join('\r\n');
      }
      return origGetAllHeaders.call(this);
    };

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
            Promise.resolve(dispatchApiRequest(apiPath, parsed.search, new Request(canonicalUrl, reqInit), () => nativeFetch(parsed.href, reqInit)))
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
                this.__plResHeaders = res.headers;
                Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
                Object.defineProperty(this, 'status', { value: res.status, configurable: true });
                Object.defineProperty(this, 'statusText', { value: res.statusText || '', configurable: true });
                Object.defineProperty(this, 'responseURL', { value: canonicalUrl, configurable: true });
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

  // Resolve dynamic VFS media <img src="/thumbnail?..."> / "/characters/..." synchronously before browser network fetch
  function installVfsMediaObserver(): void {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const blobCache = new Map<string, string>();
    const pendingCache = new Map<string, Promise<string | null>>();
    const VFS_MEDIA_RE = /^\/(?:thumbnail(?:\?|$)|characters\/|User(?:%20| )Avatars\/|user\/)/;

    const extractVfsMediaKey = (rawSrc: string | null | undefined): { apiPath: string; search: string; key: string } | null => {
      if (!rawSrc || rawSrc.startsWith('blob:') || rawSrc.startsWith('data:')) return null;
      try {
        const parsed = new URL(rawSrc, globalThis.location?.href || 'https://pureluker.local/');
        if (!isSameOriginUrl(parsed)) return null;
        const apiPath = normalizeApiPath(parsed.pathname);
        const key = `${apiPath}${parsed.search}`;
        if (!VFS_MEDIA_RE.test(key)) return null;
        return { apiPath, search: parsed.search, key };
      } catch {
        return null;
      }
    };

    const resolveKeyToBlob = (hit: { apiPath: string; search: string; key: string }): Promise<string | null> => {
      const cached = blobCache.get(hit.key);
      if (cached) return Promise.resolve(cached);
      const existing = pendingCache.get(hit.key);
      if (existing) return existing;
      const p = dispatchApiRequest(hit.apiPath, hit.search, new Request(`https://pureluker.local${hit.key}`))
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob) return null;
          const url = URL.createObjectURL(blob);
          blobCache.set(hit.key, url);
          return url;
        })
        .catch(() => null)
        .finally(() => pendingCache.delete(hit.key));
      pendingCache.set(hit.key, p);
      return p;
    };

    const imgSrcDesc = typeof HTMLImageElement !== 'undefined'
      ? Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
      : undefined;
    const setNativeImgSrc = (img: HTMLImageElement, val: string) => {
      if (imgSrcDesc?.set) imgSrcDesc.set.call(img, val);
      else img.setAttribute('src', val);
    };

    const resolveImg = (img: HTMLImageElement, overrideRaw?: string | null) => {
      const rawSrc = overrideRaw ?? img.getAttribute('data-pl-vfs-src') ?? img.getAttribute('src');
      const hit = extractVfsMediaKey(rawSrc);
      if (!hit) return;
      img.removeAttribute('data-pl-vfs-src');
      const cached = blobCache.get(hit.key);
      if (cached) {
        setNativeImgSrc(img, cached);
        return;
      }
      img.dataset.plPendingVfs = hit.key;
      setNativeImgSrc(img, TRANSPARENT_PIXEL);
      void resolveKeyToBlob(hit).then((url) => {
        if (url && img.dataset.plPendingVfs === hit.key) {
          setNativeImgSrc(img, url);
        }
      });
    };

    if (imgSrcDesc?.set && imgSrcDesc.get) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        enumerable: imgSrcDesc.enumerable,
        get() {
          return imgSrcDesc.get!.call(this);
        },
        set(val: string) {
          const hit = extractVfsMediaKey(String(val ?? ''));
          if (hit) {
            resolveImg(this, String(val));
            return;
          }
          delete (this as HTMLImageElement).dataset?.plPendingVfs;
          imgSrcDesc.set!.call(this, val);
        },
      });
    }

    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function setAttribute(name: string, value: string) {
      if (this.tagName === 'IMG' && String(name).toLowerCase() === 'src') {
        const hit = extractVfsMediaKey(String(value ?? ''));
        if (hit) {
          resolveImg(this as HTMLImageElement, String(value));
          return;
        }
      }
      return origSetAttr.call(this, name, value);
    };

    const rewriteVfsImgHtml = (html: string): string => {
      if (typeof html !== 'string' || !/(?:thumbnail|characters\/|User(?:%20| )Avatars\/|\/user\/)/i.test(html)) {
        return html;
      }
      return html.replace(
        /(<img\b[^>]*?\s)src=(["'])([^"']+)\2/gi,
        (full, pre, _q, srcVal) => {
          const hit = extractVfsMediaKey(srcVal);
          if (!hit) return full;
          return `${pre}src="${TRANSPARENT_PIXEL}" data-pl-vfs-src="${srcVal.replace(/"/g, '&quot;')}"`;
        },
      );
    };

    const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    if (innerHtmlDesc?.set && innerHtmlDesc.get) {
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        enumerable: innerHtmlDesc.enumerable,
        get() {
          return innerHtmlDesc.get!.call(this);
        },
        set(val: string) {
          innerHtmlDesc.set!.call(this, rewriteVfsImgHtml(val));
          if (this instanceof Element) {
            this.querySelectorAll<HTMLImageElement>('img[data-pl-vfs-src]').forEach((img) => resolveImg(img));
          }
        },
      });
    }

    const origCreateFrag = typeof Range !== 'undefined' ? Range.prototype.createContextualFragment : null;
    if (origCreateFrag) {
      Range.prototype.createContextualFragment = function createContextualFragment(html: string) {
        const frag = origCreateFrag.call(this, rewriteVfsImgHtml(html));
        frag.querySelectorAll<HTMLImageElement>('img[data-pl-vfs-src]').forEach((img) => resolveImg(img));
        return frag;
      };
    }

    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes' && m.target instanceof HTMLImageElement) {
          resolveImg(m.target);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((node) => {
            if (node instanceof HTMLImageElement) resolveImg(node);
            else if (node instanceof Element) node.querySelectorAll('img').forEach((img) => resolveImg(img));
          });
        }
      }
    });
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'data-pl-vfs-src'] });
  }

  if (typeof document !== 'undefined') {
    const bootUi = () => {
      installDynamicBranding();
      installGlobalSmartFetch();
      hostControlCenterHandle = installHostControlCenter({
        getActiveEngine: resolveRuntimeActiveEngine,
        switchEngine,
        onMountBackendTab: (slot) => installTransportUi(transportState, remoteClient, nativeClient, slot),
        getDiagnosticsSummary: () =>
          JSON.stringify(
            {
              activeEngine: resolveRuntimeActiveEngine(),
              buildTarget: TARGET_ID,
              hostMode: HOST_MODE,
              basePath: BASE_PATH,
              hasServiceWorker: Boolean(typeof navigator !== 'undefined' && navigator.serviceWorker?.controller),
              singleFile: Boolean(g.__PL_SINGLEFILE_VFS__),
            },
            null,
            2,
          ),
      });
      installUpdateCenterAdapter();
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
