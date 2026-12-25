export interface SmartFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  proxyUrl?: string;
  proxyKey?: string;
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

interface HostBridge {
  version: string;
  transport: string;
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
    status: number;
    headers: Record<string, string>;
    bodyBase64?: string;
    bodyText?: string;
  }>;
}

function getGlobalBridge(): HostBridge | null {
  const g = globalThis as unknown as Record<string, unknown>;
  const b = g.__HOST_BRIDGE__ as HostBridge | undefined;
  return b && typeof b.fetch === 'function' ? b : null;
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
  if (g.__TAURI_INTERNALS__?.invoke) {
    const res = await g.__TAURI_INTERNALS__.invoke('pureluker_http_forward', {
      req: { request_id: `sf_${Date.now()}`, url, method, headers, body: bodyStr ?? null },
    });
    return makeResp(res.status, res.headers || {}, new TextEncoder().encode(res.body || ''), 'tauri');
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
    return makeResp(res.status || 200, {}, new TextEncoder().encode(res.body || ''), 'capacitor');
  }

  // 1c. HarmonyOS NEXT ArkWeb native thin shell
  if (g.PureLukerHarmonyProxy?.forward) {
    const raw = await g.PureLukerHarmonyProxy.forward(
      JSON.stringify({ requestId: `sf_${Date.now()}`, url, method, headers, body: bodyStr, stream: false }),
    );
    const res = JSON.parse(raw);
    return makeResp(res.status || 200, {}, new TextEncoder().encode(res.body || ''), 'harmony');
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
    const outHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => (outHeaders[k] = v));
    return makeResp(res.status, outHeaders, new Uint8Array(await res.arrayBuffer()), 'vscode-proxy');
  }

  // 2. Tampermonkey / Browser Extension CORS Bridge (GM_xmlhttpRequest / ASB)
  const bridge = getGlobalBridge();
  if (bridge) {
    const res = await bridge.fetch(url, { method, headers, body: bodyStr });
    const bytes = res.bodyBase64
      ? bytesFromBase64(res.bodyBase64)
      : new TextEncoder().encode(res.bodyText || '');
    return makeResp(res.status, res.headers || {}, bytes, 'extension-bridge');
  }

  // 3. Configured stateless remote CORS proxy (proxy/ or Cloudflare Worker)
  const proxyUrl = init.proxyUrl || (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_url') || '' : '');
  const proxyKey = init.proxyKey || (typeof localStorage !== 'undefined' ? localStorage.getItem('pureluker_cors_proxy_key') || '' : '');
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
    const outHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => (outHeaders[k] = v));
    return makeResp(res.status, outHeaders, new Uint8Array(await res.arrayBuffer()), 'remote-proxy');
  }

  // 4. Direct browser fetch
  const res = await fetch(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : (init.body as BodyInit | undefined),
  });
  const outHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => (outHeaders[k] = v));
  return makeResp(res.status, outHeaders, new Uint8Array(await res.arrayBuffer()), 'direct');
}

export function installGlobalSmartFetch(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (!g.__HOST_BRIDGE__ || typeof g.__HOST_BRIDGE__ !== 'object') {
    g.__HOST_BRIDGE__ = { version: 1, transport: 'host-native' };
  }
  const hostBridge = g.__HOST_BRIDGE__ as Record<string, unknown>;
  if (typeof hostBridge.fetch !== 'function') {
    hostBridge.fetch = smartFetch;
  }
}
