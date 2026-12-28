import { showEndpointAuthModal } from './shell-overlays.js';
export interface SmartFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  proxyUrl?: string;
  proxyKey?: string;
  /** Internal guard to prevent infinite recursion when called via __HOST_BRIDGE__.fetch. */
  skipGlobalBridge?: boolean;
}

export interface SmartFetchResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  bodyBytes: Uint8Array;
  text: () => string;
  json: <T = unknown>() => T;
  transport: 'tauri' | 'harmony' | 'vscode-proxy' | 'extension-bridge' | 'remote-proxy' | 'direct';
}

interface HostBridgeLike {
  version?: number | string;
  transport?: string;
  capabilities?: () => {
    crossOriginHttp?: boolean;
    customHeaders?: boolean;
    streaming?: boolean;
    webview?: boolean;
    transport?: string;
  };
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  webview?: { isSupported?: () => boolean };
}

export interface RemoteProxyTransport {
  isActive: () => boolean;
  fetchResponse: (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal },
  ) => Promise<Response>;
}

const HOST_BRIDGE_WRAPPER_TAG = Symbol.for('pureluker.smartFetchWrapper');
const rawNativeFetch: typeof fetch | null =
  typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
let savedExternalBridge: HostBridgeLike | null = null;
let remoteProxyTransport: RemoteProxyTransport | null = null;
let requestCounter = 0;

export function setRemoteProxyTransport(provider: RemoteProxyTransport | null): void {
  remoteProxyTransport = provider;
}

function isVirtualInvalidHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl, typeof location !== 'undefined' ? location.href : 'https://localhost/').hostname.toLowerCase();
    return host === 'invalid' || host.endsWith('.invalid');
  } catch {
    return false;
  }
}

function getDirectFetch(): typeof fetch {
  if (rawNativeFetch) return rawNativeFetch;
  if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
  throw new Error('No fetch implementation available');
}

function nextRequestId(): string {
  requestCounter += 1;
  return `sf_${Date.now().toString(36)}_${requestCounter}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function isOurWrapper(fn: unknown): boolean {
  return typeof fn === 'function' && Boolean((fn as unknown as Record<symbol, unknown>)[HOST_BRIDGE_WRAPPER_TAG]);
}

function getExternalBridge(): HostBridgeLike | null {
  const g = globalThis as unknown as Record<string, unknown>;
  const b = g.__HOST_BRIDGE__ as HostBridgeLike | undefined;
  if (b && typeof b.fetch === 'function' && !isOurWrapper(b.fetch)) {
    return b;
  }
  return null;
}

function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function makeResp(
  status: number,
  headers: Record<string, string>,
  bodyBytes: Uint8Array,
  transport: SmartFetchResponse['transport'],
): SmartFetchResponse {
  const dec = new TextDecoder();
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    bodyBytes,
    text: () => dec.decode(bodyBytes),
    json: <T = unknown>() => JSON.parse(dec.decode(bodyBytes)) as T,
    transport,
  };
}

function resolveQueryProxy(): { url: string; key: string } | null {
  try {
    if (typeof location === 'undefined') return null;
    const sp = new URLSearchParams(location.search);
    const url = sp.get('pureluker_proxy');
    if (!url) return null;
    return { url, key: sp.get('pureluker_proxy_key') || '' };
  } catch {
    return null;
  }
}

function getTauriInvoke(): ((cmd: string, args: Record<string, unknown>) => Promise<any>) | null {
  const g = globalThis as unknown as Record<string, any>;
  if (typeof g.__TAURI_INTERNALS__?.invoke === 'function') {
    return g.__TAURI_INTERNALS__.invoke.bind(g.__TAURI_INTERNALS__);
  }
  if (typeof g.__TAURI__?.core?.invoke === 'function') {
    return g.__TAURI__.core.invoke.bind(g.__TAURI__.core);
  }
  return null;
}


async function invokeTauriForwardWithGuard(
  tauriInvoke: (cmd: string, args: Record<string, unknown>) => Promise<any>,
  cmd: string,
  args: Record<string, unknown>,
  targetUrl: string,
): Promise<any> {
  try {
    return await tauriInvoke(cmd, args);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const match = msg.match(/PURELUKER_ENDPOINT_AUTH_REQUIRED:([^\s]+)/);
    if (!match) throw err;
    const host = match[1];
    const choice = await showEndpointAuthModal(host, targetUrl);
    if (choice === 'deny') {
      throw new Error(`Outbound request to ${host} blocked by user`);
    }
    await tauriInvoke('desktop_shell_allow_outbound_host', {
      host,
      persist: choice === 'always',
    });
    return await tauriInvoke(cmd, args);
  }
}

export function getConfiguredProxy(init?: SmartFetchInit): { proxyUrl: string; proxyKey: string } {
  const proxyUrl =
    init?.proxyUrl ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_url') || '' : '');
  const proxyKey =
    init?.proxyKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_key') || '' : '');
  return { proxyUrl, proxyKey };
}

export function setConfiguredProxy(proxyUrl: string, proxyKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cleanUrl = proxyUrl.trim();
    const cleanKey = proxyKey.trim();
    if (cleanUrl) localStorage.setItem('pureluker_cors_proxy_url', cleanUrl);
    else localStorage.removeItem('pureluker_cors_proxy_url');
    if (cleanKey) localStorage.setItem('pureluker_cors_proxy_key', cleanKey);
    else localStorage.removeItem('pureluker_cors_proxy_key');
  } catch {
    // ignore storage errors
  }
}

function headersObjToPlain(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  if (typeof (h as Headers).forEach === 'function') {
    (h as Headers).forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (typeof h === 'object') {
    for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
      if (v !== undefined) out[k] = String(v);
    }
  }
  return out;
}

export function detectActiveCorsTransport(): {
  cors: boolean;
  transport: string;
} {
  const g = globalThis as unknown as Record<string, any>;
  if (getTauriInvoke()) return { cors: true, transport: 'host-native' };
  if (g.PureLukerHarmonyProxy?.forward) return { cors: true, transport: 'host-native' };
  if (resolveQueryProxy()) return { cors: true, transport: 'stateless-proxy' };
  if (remoteProxyTransport?.isActive()) return { cors: true, transport: 'remote-proxy' };
  const ext = getExternalBridge();
  if (ext) {
    const extCaps = typeof ext.capabilities === 'function' ? ext.capabilities() : null;
    return { cors: Boolean(extCaps?.crossOriginHttp), transport: ext.transport || 'extension-bridge' };
  }
  if (getConfiguredProxy().proxyUrl) return { cors: true, transport: 'stateless-proxy' };
  return { cors: false, transport: 'direct-fetch' };
}

async function decodeExternalBridgeResponse(webRes: Response): Promise<SmartFetchResponse> {
  const outHeaders = headersObjToPlain(webRes.headers);
  const bytes = new Uint8Array(await webRes.arrayBuffer());
  return makeResp(webRes.status, outHeaders, bytes, 'extension-bridge');
}

export async function smartFetch(url: string, init: SmartFetchInit = {}): Promise<SmartFetchResponse> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = init.headers ? { ...init.headers } : {};
  const isBinaryBody = init.body instanceof Uint8Array;
  const bodyStr = isBinaryBody
    ? undefined
    : typeof init.body === 'string'
      ? init.body
      : undefined;
  const bodyBase64 = isBinaryBody ? bytesToBase64(init.body as Uint8Array) : undefined;
  const textBodyOrFallback = isBinaryBody
    ? new TextDecoder().decode(init.body as Uint8Array)
    : bodyStr;
  const reqId = nextRequestId();

  // 0. RFC 2606 *.invalid virtual hosts must stay in-page via live globalThis.fetch
  //    so browser extension / userscript / multi-webview fetch interceptors always receive them,
  //    even when a remote CORS proxy or native shell HTTP forwarder is active.
  if (isVirtualInvalidHost(url) && typeof globalThis.fetch === 'function') {
    const res = await globalThis.fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
      signal: init.signal,
    });
    return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'direct');
  }

  const g = globalThis as unknown as Record<string, any>;

  // 1a. Tauri 2 native thin shell
  const tauriInvoke = getTauriInvoke();
  if (tauriInvoke) {
    const res = await invokeTauriForwardWithGuard(
      tauriInvoke,
      'pureluker_http_forward',
      { req: { request_id: reqId, url, method, headers, body: textBodyOrFallback ?? null, body_base64: bodyBase64 ?? null } },
      url,
    );
    const bytes = typeof res.body_base64 === 'string'
      ? bytesFromBase64(res.body_base64)
      : new TextEncoder().encode(res.body || '');
    return makeResp(res.status, headersObjToPlain(res.headers), bytes, 'tauri');
  }

  // 1b. HarmonyOS NEXT ArkWeb native thin shell
  if (g.PureLukerHarmonyProxy?.forward) {
    const raw = await g.PureLukerHarmonyProxy.forward(
      JSON.stringify({ requestId: reqId, url, method, headers, body: textBodyOrFallback, bodyBase64, stream: false }),
    );
    const res = JSON.parse(raw);
    const bytes = typeof res.bodyBase64 === 'string'
      ? bytesFromBase64(res.bodyBase64)
      : new TextEncoder().encode(res.body || '');
    return makeResp(res.status || 200, headersObjToPlain(res.headers), bytes, 'harmony');
  }

  // 1d. VS Code extension loopback token proxy
  const qProxy = resolveQueryProxy();
  if (qProxy) {
    const res = await getDirectFetch()(qProxy.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(qProxy.key ? { 'X-PureLuker-Proxy-Key': qProxy.key } : {}),
      },
      body: JSON.stringify({ url, method, headers, body: bodyStr, bodyBase64 }),
      signal: init.signal,
    });
    return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'vscode-proxy');
  }

  // 1e. Connected PT/PL v1 remote backend proxy
  if (remoteProxyTransport?.isActive()) {
    const rawRes = await remoteProxyTransport.fetchResponse(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (isBinaryBody ? (init.body as Uint8Array) : bodyStr),
      signal: init.signal,
    });
    return makeResp(rawRes.status, headersObjToPlain(rawRes.headers), new Uint8Array(await rawRes.arrayBuffer()), 'remote-proxy');
  }

  // 2. External Browser Extension / Userscript CORS Bridge (never recurse into our own wrapper)
  const bridge = init.skipGlobalBridge ? savedExternalBridge : getExternalBridge();
  if (bridge && typeof bridge.fetch === 'function' && !isOurWrapper(bridge.fetch)) {
    const rawRes = await bridge.fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
      signal: init.signal,
    });
    return decodeExternalBridgeResponse(rawRes);
  }

  // 3. Configured stateless remote CORS proxy (proxy/ or Cloudflare Worker)
  const { proxyUrl, proxyKey } = getConfiguredProxy(init);
  if (proxyUrl) {
    const endpoint = proxyUrl.endsWith('/v1/proxy') ? proxyUrl : `${proxyUrl.replace(/\/+$/, '')}/v1/proxy`;
    const res = await getDirectFetch()(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(proxyKey ? { 'X-PureLuker-Proxy-Key': proxyKey } : {}),
      },
      body: JSON.stringify({ url, method, headers, body: bodyStr, bodyBase64 }),
      signal: init.signal,
    });
    return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'remote-proxy');
  }

  // 4. Direct browser fetch (bypassing any frontend/extension monkey-patches)
  const res = await getDirectFetch()(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
    signal: init.signal,
  });
  return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'direct');
}

/**
 * Streaming-aware HTTP forwarder returning a standard Web Response.
 * Uses Tauri `pureluker_sse_forward` (`pureluker://stream`) and HarmonyOS
 * `requestInStream` (`window.__purelukerHarmonyStream`) when available, and
 * passes through real ReadableStream responses for VS Code / remote proxy / direct fetch.
 */
export async function smartFetchResponse(url: string, init: SmartFetchInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = init.headers ? { ...init.headers } : {};
  const isBinaryBody = init.body instanceof Uint8Array;
  const bodyStr = isBinaryBody
    ? undefined
    : typeof init.body === 'string'
      ? init.body
      : undefined;
  const bodyBase64 = isBinaryBody ? bytesToBase64(init.body as Uint8Array) : undefined;
  const textBodyOrFallback = isBinaryBody ? new TextDecoder().decode(init.body as Uint8Array) : bodyStr;
  const reqId = nextRequestId();
  const g = globalThis as unknown as Record<string, any>;
  const wantsStream =
    /text\/event-stream/i.test(headers.Accept || headers.accept || '') ||
    (typeof bodyStr === 'string' && /"stream"\s*:\s*true/.test(bodyStr));

  // 0. RFC 2606 *.invalid virtual hosts always route to live globalThis.fetch (streaming pass-through)
  if (isVirtualInvalidHost(url) && typeof globalThis.fetch === 'function') {
    return await globalThis.fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
      signal: init.signal,
    });
  }

  // Tauri 2 true SSE streaming
  const tauriInvoke = getTauriInvoke();
  if (tauriInvoke && wantsStream && typeof g.__TAURI__?.event?.listen === 'function') {
    const encoder = new TextEncoder();
    let unlisten: (() => void) | null = null;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          unlisten = await g.__TAURI__.event.listen('pureluker://stream', (ev: any) => {
            const p = ev?.payload;
            if (!p || p.request_id !== reqId) return;
            if (p.chunk) controller.enqueue(encoder.encode(String(p.chunk)));
            if (p.error) {
              try { controller.error(new Error(String(p.error))); } catch {}
              unlisten?.();
              return;
            }
            if (p.done) {
              try { controller.close(); } catch {}
              unlisten?.();
            }
          });
        } catch (err) {
          controller.error(err);
        }
      },
      cancel() {
        try { unlisten?.(); } catch {}
      },
    });
    const status = await invokeTauriForwardWithGuard(
      tauriInvoke,
      'pureluker_sse_forward',
      { req: { request_id: reqId, url, method, headers, body: textBodyOrFallback ?? null, body_base64: bodyBase64 ?? null } },
      url,
    );
    return new Response(stream, {
      status: Number(status) || 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  // HarmonyOS ArkWeb true SSE streaming
  if (g.PureLukerHarmonyProxy?.forward && wantsStream) {
    const encoder = new TextEncoder();
    const prevHandler = g.__purelukerHarmonyStream;
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const handler = (raw: string) => {
          if (closed) return;
          try {
            const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
            if (p?.requestId !== reqId) {
              if (typeof prevHandler === 'function') prevHandler(raw);
              return;
            }
            if (p.chunk) controller.enqueue(encoder.encode(String(p.chunk)));
            if (p.done) {
              closed = true;
              try { controller.close(); } catch {}
            }
          } catch {}
        };
        g.__purelukerHarmonyStream = handler;
        void g.PureLukerHarmonyProxy.forward(
          JSON.stringify({ requestId: reqId, url, method, headers, body: textBodyOrFallback, bodyBase64, stream: true }),
        ).catch((err: unknown) => {
          if (!closed) {
            closed = true;
            try { controller.error(err); } catch {}
          }
        });
      },
      cancel() {
        closed = true;
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  // Direct / proxy / extension-bridge streaming pass-through without buffering
  const qProxy = resolveQueryProxy();
  if (qProxy) {
    return await getDirectFetch()(qProxy.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(qProxy.key ? { 'X-PureLuker-Proxy-Key': qProxy.key } : {}) },
      body: JSON.stringify({ url, method, headers, body: bodyStr, bodyBase64 }),
      signal: init.signal,
    });
  }
  if (remoteProxyTransport?.isActive()) {
    return await remoteProxyTransport.fetchResponse(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (init.body instanceof Uint8Array ? init.body : bodyStr),
      signal: init.signal,
    });
  }
  const bridge = init.skipGlobalBridge ? savedExternalBridge : getExternalBridge();
  if (bridge && typeof bridge.fetch === 'function' && !isOurWrapper(bridge.fetch)) {
    return await bridge.fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
      signal: init.signal,
    });
  }
  const { proxyUrl, proxyKey } = getConfiguredProxy(init);
  if (proxyUrl) {
    const endpoint = proxyUrl.endsWith('/v1/proxy') ? proxyUrl : `${proxyUrl.replace(/\/+$/, '')}/v1/proxy`;
    return await getDirectFetch()(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(proxyKey ? { 'X-PureLuker-Proxy-Key': proxyKey } : {}) },
      body: JSON.stringify({ url, method, headers, body: bodyStr, bodyBase64 }),
      signal: init.signal,
    });
  }

  // Non-streaming Tauri/Harmony fallback to smartFetch
  if (tauriInvoke || g.PureLukerHarmonyProxy?.forward) {
    const sfRes = await smartFetch(url, init);
    const noBody = sfRes.status === 204 || sfRes.status === 205 || sfRes.status === 304;
    const outHeaders = new Headers(sfRes.headers || {});
    outHeaders.delete('content-length');
    outHeaders.delete('content-encoding');
    return new Response(noBody ? null : (sfRes.bodyBytes as BodyInit), { status: sfRes.status || 200, headers: outHeaders });
  }

  return await getDirectFetch()(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
    signal: init.signal,
  });
}

function normalizeFetchHeaders(h?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  if (h instanceof Headers) {
    h.forEach((v, k) => { out[k] = v; });
  } else if (Array.isArray(h)) {
    for (const [k, v] of h) out[k] = String(v);
  } else {
    for (const [k, v] of Object.entries(h)) {
      if (v !== undefined) out[k] = String(v);
    }
  }
  return out;
}

async function hostBridgeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') || 'GET').toUpperCase();
  const headers = normalizeFetchHeaders(init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined));
  let body: string | Uint8Array | undefined;
  if (init?.body !== undefined && init?.body !== null) {
    if (typeof init.body === 'string') body = init.body;
    else if (init.body instanceof Uint8Array) body = init.body;
    else if (init.body instanceof ArrayBuffer) body = new Uint8Array(init.body);
    else if (typeof Blob !== 'undefined' && init.body instanceof Blob) body = new Uint8Array(await init.body.arrayBuffer());
    else if (init.body instanceof URLSearchParams) body = init.body.toString();
    else body = String(init.body);
  }
  const res = await smartFetch(url, { method, headers, body, signal: init?.signal ?? undefined, skipGlobalBridge: true });
  const noBody = res.status === 204 || res.status === 205 || res.status === 304;
  const outHeaders = new Headers(res.headers || {});
  outHeaders.delete('content-length');
  outHeaders.delete('content-encoding');
  return new Response(noBody ? null : (res.bodyBytes as BodyInit), {
    status: res.status || 200,
    headers: outHeaders,
  });
}
(hostBridgeFetch as unknown as Record<symbol, unknown>)[HOST_BRIDGE_WRAPPER_TAG] = true;

export function installGlobalSmartFetch(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const existing = (g.__HOST_BRIDGE__ && typeof g.__HOST_BRIDGE__ === 'object')
    ? (g.__HOST_BRIDGE__ as HostBridgeLike)
    : null;

  if (existing && typeof existing.fetch === 'function' && !isOurWrapper(existing.fetch)) {
    savedExternalBridge = existing;
    return;
  }
  savedExternalBridge = null;

  const hostBridge: HostBridgeLike = existing || {};
  hostBridge.version = 1;
  hostBridge.transport = detectActiveCorsTransport().transport;
  if (typeof hostBridge.fetch !== 'function') {
    hostBridge.fetch = hostBridgeFetch;
  }
  if (typeof hostBridge.capabilities !== 'function') {
    hostBridge.capabilities = () => {
      const detected = detectActiveCorsTransport();
      return {
        crossOriginHttp: detected.cors,
        customHeaders: detected.cors,
        streaming: true,
        webview: Boolean(hostBridge.webview?.isSupported?.()),
        transport: detected.transport,
      };
    };
  }
  g.__HOST_BRIDGE__ = hostBridge;
}
