import type { GenerationTransportState } from './transport-state.js';

export class NativeBackendError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'NativeBackendError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeNativeBackendUrl(value: string): URL {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new NativeBackendError('invalid-endpoint', 'Native backend URL is required.', 400);
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new NativeBackendError('invalid-endpoint', 'Native backend URL must be a valid absolute URL.', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NativeBackendError('invalid-endpoint', 'Native backend URL must use HTTP or HTTPS.', 400);
  }
  if (url.username || url.password) {
    throw new NativeBackendError('invalid-endpoint', 'Native backend URL must not embed credentials.', 400);
  }
  if (url.search || url.hash) {
    throw new NativeBackendError('invalid-endpoint', 'Native backend URL must not include query or hash.', 400);
  }
  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/`;
  return url;
}

/**
 * Direct adapter for connecting the PureLuker static shell to any running
 * SillyTavern, Luker, or API-compatible backend server.
 */
export class NativeBackendClient {
  readonly #fetch: typeof fetch;
  readonly #state: GenerationTransportState;

  constructor(nativeFetch: typeof fetch, state: GenerationTransportState) {
    this.#fetch = nativeFetch;
    this.#state = state;
  }

  async connect(): Promise<void> {
    const attempt = this.#state.beginNativeConnection();
    try {
      const baseUrl = normalizeNativeBackendUrl(attempt.url);
      const token = attempt.token.trim();
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const versionUrl = new URL('version', baseUrl);
      const response = await this.#fetch(versionUrl, {
        method: 'GET',
        headers,
        cache: 'no-store',
      });

      if (response.status === 401 || response.status === 403) {
        throw new NativeBackendError('native-auth-failed', 'Backend rejected the access token.', 401);
      }
      if (!response.ok) {
        throw new NativeBackendError('native-unreachable', `GET /version returned HTTP ${response.status}.`, 502);
      }

      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      const version =
        typeof data?.pkgVersion === 'string'
          ? data.pkgVersion
          : typeof data?.version === 'string'
            ? data.version
            : 'compatible';

      const ok = this.#state.completeNativeConnection(attempt, baseUrl, token, version);
      if (!ok) {
        throw new NativeBackendError('native-stale', 'Native backend settings changed during check.', 409);
      }
    } catch (err) {
      const normalized =
        err instanceof NativeBackendError
          ? err
          : new NativeBackendError(
              'native-unreachable',
              err instanceof Error ? err.message : 'Unable to reach native backend.',
              502,
            );
      this.#state.failNativeConnection(attempt.revision, normalized.message);
      throw normalized;
    }
  }

  async forward(apiPath: string, search: string, request: Request): Promise<Response> {
    const connected = this.#state.getConnectedNative();
    if (!connected) {
      throw new NativeBackendError(
        'native-not-connected',
        'Connect to a native ST/Luker backend before sending requests in native mode.',
        503,
      );
    }

    const relative = apiPath.replace(/^\/+/, '');
    const targetUrl = new URL(`${relative}${search}`, connected.baseUrl);
    const headers = new Headers(request.headers);
    headers.delete('host');
    if (connected.token && !headers.has('authorization')) {
      headers.set('Authorization', `Bearer ${connected.token}`);
    }

    const method = request.method.toUpperCase();
    const init: RequestInit = {
      method,
      headers,
      signal: request.signal,
    };
    if (method !== 'GET' && method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }

    const res = await this.#fetch(targetUrl, init);
    const outHeaders = new Headers(res.headers);
    outHeaders.set('X-PureLuker-Transport', 'native');
    return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders,
    });
  }
}
