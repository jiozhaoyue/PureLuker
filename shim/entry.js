import { VirtualRouter } from './router.js';

const router = new VirtualRouter();
const nativeFetch = globalThis.fetch.bind(globalThis);

globalThis.__PURELUKER_ROUTER__ = router;

globalThis.fetch = async function pureLukerFetch(input, init) {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || '';
  try {
    const parsed = new URL(urlStr, globalThis.location?.href || 'https://pureluker.local/');
    const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
    if (sameOrigin && router.canHandle(parsed.pathname)) {
      return await router.handle(parsed.href, init);
    }
  } catch {
    // Pass through non-standard URLs
  }
  return nativeFetch(input, init);
};

if (typeof XMLHttpRequest !== 'undefined') {
  const NativeXHR = XMLHttpRequest;
  const origOpen = NativeXHR.prototype.open;
  const origSend = NativeXHR.prototype.send;

  NativeXHR.prototype.open = function open(method, url, ...rest) {
    this.__plMethod = method;
    this.__plUrl = typeof url === 'string' ? url : String(url);
    return origOpen.call(this, method, url, ...rest);
  };

  NativeXHR.prototype.send = function send(body) {
    try {
      const parsed = new URL(this.__plUrl, globalThis.location?.href || 'https://pureluker.local/');
      const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
      if (sameOrigin && router.canHandle(parsed.pathname)) {
        router
          .handle(parsed.href, { method: this.__plMethod || 'GET', body })
          .then(async (res) => {
            const text = await res.text();
            Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(this, 'status', { value: res.status, configurable: true });
            Object.defineProperty(this, 'responseText', { value: text, configurable: true });
            Object.defineProperty(this, 'response', { value: text, configurable: true });
            this.onreadystatechange?.();
            this.onload?.();
          })
          .catch((err) => {
            this.onerror?.(err);
          });
        return;
      }
    } catch {
      // Fallback to native XHR
    }
    return origSend.call(this, body);
  };
}
