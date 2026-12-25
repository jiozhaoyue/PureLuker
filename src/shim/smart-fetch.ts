export interface SmartFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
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
  transport: 'tauri' | 'capacitor' | 'harmony' | 'vscode-proxy' | 'extension-bridge' | 'remote-proxy' | 'direct';
}

interface HostBridgeLike {
  version?: number | string;
  transport?: string;
  capabilities?: () => {
    cors?: boolean;
    crossOriginHttp?: boolean;
    customHeaders?: boolean;
    streaming?: boolean;
    webview?: boolean;
    transport?: string;
  };
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<unknown>;
  webview?: { isSupported?: () => boolean };
}

const HOST_BRIDGE_WRAPPER_TAG = Symbol.for('pureluker.smartFetchWrapper');
let savedExternalBridge: HostBridgeLike | null = null;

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

function getConfiguredProxy(init?: SmartFetchInit): { proxyUrl: string; proxyKey: string } {
  const proxyUrl =
    init?.proxyUrl ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_url') || '' : '');
  const proxyKey =
    init?.proxyKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_key') || '' : '');
  return { proxyUrl, proxyKey };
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
  if (g.Capacitor?.Plugins?.PureLukerProxy?.forward) return { cors: true, transport: 'host-native' };
  if (g.PureLukerHarmonyProxy?.forward) return { cors: true, transport: 'host-native' };
  if (resolveQueryProxy()) return { cors: true, transport: 'stateless-proxy' };
  const ext = getExternalBridge();
  if (ext) {
    const extCaps = typeof ext.capabilities === 'function' ? ext.capabilities() : null;
    const isCors = extCaps ? Boolean(extCaps.cors ?? extCaps.crossOriginHttp) : ext.transport !== 'direct-fetch';
    return { cors: isCors, transport: ext.transport || 'extension-bridge' };
  }
  if (getConfiguredProxy().proxyUrl) return { cors: true, transport: 'stateless-proxy' };
  return { cors: false, transport: 'direct-fetch' };
}

async function decodeExternalBridgeResponse(raw: unknown): Promise<SmartFetchResponse> {
  if (raw instanceof Response || (raw && typeof (raw as Response).arrayBuffer === 'function')) {
    const webRes = raw as Response;
    const outHeaders = headersObjToPlain(webRes.headers);
    const bytes = new Uint8Array(await webRes.arrayBuffer());
    return makeResp(webRes.status, outHeaders, bytes, 'extension-bridge');
  }
  const r = (raw || {}) as {
    status?: number;
    headers?: Record<string, string>;
    bodyBase64?: string;
    bodyBytes?: Uint8Array;
    bodyText?: string;
  };
  let bytes: Uint8Array;
  if (r.bodyBytes instanceof Uint8Array) {
    bytes = r.bodyBytes;
  } else if (typeof r.bodyBase64 === 'string') {
    bytes = bytesFromBase64(r.bodyBase64);
  } else {
    bytes = new TextEncoder().encode(r.bodyText || '');
  }
  return makeResp(Number(r.status) || 200, headersObjToPlain(r.headers), bytes, 'extension-bridge');
}

export async function smartFetch(url: string, init: SmartFetchInit = {}): Promise<SmartFetchResponse> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = init.headers ? { ...init.headers } : {};
  const bodyStr =
    init.body instanceof Uint8Array
      ? new TextDecoder().decode(init.body)
      : typeof init.body === 'string'
        ? init.body
        : undefined;

  const g = globalThis as unknown as Record<string, any>;

  // 1a. Tauri 2 native thin shell
  const tauriInvoke = getTauriInvoke();
  if (tauriInvoke) {
    const res = await tauriInvoke('pureluker_http_forward', {
      req: { request_id: `sf_${Date.now()}`, url, method, headers, body: bodyStr ?? null },
    });
    const bytes = typeof res.body_base64 === 'string'
      ? bytesFromBase64(res.body_base64)
      : new TextEncoder().encode(res.body || '');
    return makeResp(res.status, headersObjToPlain(res.headers), bytes, 'tauri');
  }

  // 1b. Capacitor (Android / iOS) native thin shell
  if (g.Capacitor?.Plugins?.PureLukerProxy?.forward) {
    const res = await g.Capacitor.Plugins.PureLukerProxy.forward({
      requestId: `sf_${Date.now()}`,
      url,
      method,
      headers,
      body: bodyStr,
      stream: false,
    });
    const bytes = typeof res.bodyBase64 === 'string'
      ? bytesFromBase64(res.bodyBase64)
      : new TextEncoder().encode(res.body || '');
    return makeResp(res.status || 200, headersObjToPlain(res.headers), bytes, 'capacitor');
  }

  // 1c. HarmonyOS NEXT ArkWeb native thin shell
  if (g.PureLukerHarmonyProxy?.forward) {
    const raw = await g.PureLukerHarmonyProxy.forward(
      JSON.stringify({ requestId: `sf_${Date.now()}`, url, method, headers, body: bodyStr, stream: false }),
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
    const res = await fetch(qProxy.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(qProxy.key ? { 'X-PureLuker-Proxy-Key': qProxy.key } : {}),
      },
      body: JSON.stringify({ url, method, headers, body: bodyStr }),
    });
    return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'vscode-proxy');
  }

  // 2. External Browser Extension / Userscript CORS Bridge (never recurse into our own wrapper)
  const bridge = init.skipGlobalBridge ? savedExternalBridge : getExternalBridge();
  if (bridge && typeof bridge.fetch === 'function' && !isOurWrapper(bridge.fetch)) {
    const rawRes = await bridge.fetch(url, { method, headers, body: bodyStr });
    return decodeExternalBridgeResponse(rawRes);
  }

  // 3. Configured stateless remote CORS proxy (proxy/ or Cloudflare Worker)
  const { proxyUrl, proxyKey } = getConfiguredProxy(init);
  if (proxyUrl) {
    const endpoint = proxyUrl.endsWith('/v1/proxy') ? proxyUrl : `${proxyUrl.replace(/\/+$/, '')}/v1/proxy`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(proxyKey ? { 'X-PureLuker-Proxy-Key': proxyKey } : {}),
      },
      body: JSON.stringify({ url, method, headers, body: bodyStr }),
    });
    return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'remote-proxy');
  }

  // 4. Direct browser fetch
  const res = await fetch(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
  });
  return makeResp(res.status, headersObjToPlain(res.headers), new Uint8Array(await res.arrayBuffer()), 'direct');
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
  const res = await smartFetch(url, { method, headers, body, skipGlobalBridge: true });
  const noBody = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(noBody ? null : (res.bodyBytes as BodyInit), {
    status: res.status || 200,
    headers: res.headers || {},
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
        cors: detected.cors,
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
