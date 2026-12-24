import { createVirtualApp, canHandlePath } from './router.js';

const app = createVirtualApp();
const nativeFetch = globalThis.fetch.bind(globalThis);

(globalThis as Record<string, unknown>).__PURELUKER_APP__ = app;

globalThis.fetch = async function pureLukerFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const urlStr =
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    const parsed = new URL(urlStr, globalThis.location?.href || 'https://pureluker.local/');
    const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
    if (sameOrigin && canHandlePath(parsed.pathname)) {
      const req = input instanceof Request ? input : new Request(parsed.href, init);
      return await app.fetch(req);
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
    this.__plUrl = typeof url === 'string' ? url : url.href;
    return origOpen.call(this, method, url, Boolean(asyncFlag), username ?? null, password ?? null);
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
      if (sameOrigin && canHandlePath(parsed.pathname)) {
        const method = (this.__plMethod || 'GET').toUpperCase();
        const reqInit: RequestInit = { method };
        if (method !== 'GET' && method !== 'HEAD' && body != null && !(body instanceof Document)) {
          reqInit.body = body;
        }
        Promise.resolve(app.fetch(new Request(parsed.href, reqInit)))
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
    } catch {
      // Fallback to native XHR
    }
    return origSend.call(this, body);
  };
}
