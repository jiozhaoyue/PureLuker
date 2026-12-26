import type { GenerationTransportState } from './transport-state.js';

export const SUPPORTED_PROXY_PROTOCOLS = [
  'pure-tavern-generation-proxy',
  'pure-luker-generation-proxy',
] as const;

export const REMOTE_BACKEND_PROTOCOL_VERSION = 1;

export interface RemoteBackendHealth {
  status: 'ok';
  service?: string;
  protocol: string;
  protocolVersion: number;
}

export interface RemoteBackendProxyRequest {
  protocol: string;
  protocolVersion: number;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string | null;
    bodyBase64?: string;
  };
}

export class RemoteBackendError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'RemoteBackendError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeRemoteBackendUrl(value: string): URL {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new RemoteBackendError('invalid-endpoint', 'Remote backend URL is required.', 400);
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new RemoteBackendError('invalid-endpoint', 'Remote backend URL must be a valid absolute URL.', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RemoteBackendError('invalid-endpoint', 'Remote backend URL must use HTTP or HTTPS.', 400);
  }
  if (url.username || url.password) {
    throw new RemoteBackendError('invalid-endpoint', 'Remote backend URL must not embed credentials.', 400);
  }
  if (url.search || url.hash) {
    throw new RemoteBackendError('invalid-endpoint', 'Remote backend URL must not include query or hash.', 400);
  }
  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/`;
  return url;
}

function isValidHealth(value: unknown): value is RemoteBackendHealth {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const h = value as Partial<RemoteBackendHealth>;
  return (
    h.status === 'ok' &&
    typeof h.protocol === 'string' &&
    (SUPPORTED_PROXY_PROTOCOLS as readonly string[]).includes(h.protocol) &&
    h.protocolVersion === REMOTE_BACKEND_PROTOCOL_VERSION
  );
}

export class RemoteBackendClient {
  readonly #fetch: typeof fetch;
  readonly #state: GenerationTransportState;

  constructor(nativeFetch: typeof fetch, state: GenerationTransportState) {
    this.#fetch = nativeFetch;
    this.#state = state;
  }

  async connect(): Promise<void> {
    const attempt = this.#state.beginRemoteConnection();
    try {
      const baseUrl = normalizeRemoteBackendUrl(attempt.url);
      const key = attempt.key.trim();
      if (!key) {
        throw new RemoteBackendError('invalid-request', 'Remote backend access key is required.', 400);
      }

      const healthUrl = new URL('v1/health', baseUrl);
      const response = await this.#fetch(healthUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${key}`,
        },
        cache: 'no-store',
      });

      if (response.status === 401 || response.status === 403) {
        throw new RemoteBackendError('remote-backend-authentication', 'Remote backend rejected the access key.', 401);
      }
      if (!response.ok) {
        throw new RemoteBackendError(
          'remote-backend-unreachable',
          `Health check returned HTTP ${response.status}.`,
          502,
        );
      }

      const health = await response.json().catch(() => null);
      if (!isValidHealth(health)) {
        throw new RemoteBackendError(
          'remote-backend-protocol',
          'Server does not implement pure-tavern-generation-proxy or pure-luker-generation-proxy v1.',
          502,
        );
      }

      const ok = this.#state.completeRemoteConnection(attempt, baseUrl, key, health.protocol);
      if (!ok) {
        throw new RemoteBackendError(
          'remote-backend-not-connected',
          'Remote backend settings changed during connection check.',
          409,
        );
      }
    } catch (err) {
      const normalized =
        err instanceof RemoteBackendError
          ? err
          : new RemoteBackendError(
              'remote-backend-unreachable',
              err instanceof Error ? err.message : 'Unable to reach remote backend.',
              502,
            );
      this.#state.failRemoteConnection(attempt.revision, normalized.message);
      throw normalized;
    }
  }

  async sendProxy(
    targetUrl: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | null; bodyBase64?: string; signal?: AbortSignal },
  ): Promise<Response> {
    const remote = this.#state.getConnectedRemote();
    if (!remote) {
      throw new RemoteBackendError(
        'remote-backend-not-connected',
        'Connect to a remote backend before sending requests in remote mode.',
        503,
      );
    }

    const payload: RemoteBackendProxyRequest = {
      protocol: remote.protocol,
      protocolVersion: REMOTE_BACKEND_PROTOCOL_VERSION,
      request: {
        url: targetUrl,
        method: (init.method ?? 'POST').toUpperCase(),
        headers: init.headers ?? { 'Content-Type': 'application/json' },
        body: init.body ?? null,
        ...(init.bodyBase64 !== undefined ? { bodyBase64: init.bodyBase64 } : {}),
      },
    };

    const proxyUrl = new URL('v1/proxy', remote.baseUrl);
    const res = await this.#fetch(proxyUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${remote.key}`,
      },
      body: JSON.stringify(payload),
      signal: init.signal,
    });

    const headers = new Headers(res.headers);
    headers.set('X-PureLuker-Transport', 'remote');
    return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
}
