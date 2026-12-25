import { Buffer } from 'buffer';
import { Readable } from '../stream.js';

export class FetchError extends Error {
  type = 'system';
  code?: string;
  constructor(message: string, type = 'system', sysErr?: any) {
    super(message);
    this.name = 'FetchError';
    this.type = type;
    this.code = sysErr?.code;
  }
}

export const Headers = globalThis.Headers;
export const Request = globalThis.Request;

function getNativeOrSmartFetch(): typeof globalThis.fetch {
  const g = globalThis as any;
  if (typeof g.__PURELUKER_OUTBOUND_FETCH__ === 'function') {
    return g.__PURELUKER_OUTBOUND_FETCH__;
  }
  if (typeof g.__PURELUKER_RAW_FETCH__ === 'function') {
    return g.__PURELUKER_RAW_FETCH__;
  }
  return globalThis.fetch.bind(globalThis);
}

function wrapResponse(res: globalThis.Response): any {
  let cachedBody: any = null;
  let bodyConsumed = false;
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
    url: res.url,
    redirected: res.redirected,
    type: res.type,
    get body() {
      if (!cachedBody) {
        bodyConsumed = true;
        cachedBody = res.body ? Readable.fromWeb(res.body) : Readable.from([]);
      }
      return cachedBody;
    },
    get bodyUsed() {
      return bodyConsumed || res.bodyUsed;
    },
    text: () => { bodyConsumed = true; return res.text(); },
    json: () => { bodyConsumed = true; return res.json(); },
    arrayBuffer: () => { bodyConsumed = true; return res.arrayBuffer(); },
    blob: () => { bodyConsumed = true; return res.blob(); },
    buffer: async () => { bodyConsumed = true; return Buffer.from(await res.arrayBuffer()); },
    clone: () => wrapResponse(res.clone()),
  };
}

export default async function nodeFetch(url: string | URL | Request, init?: any): Promise<any> {
  const fetchFn = getNativeOrSmartFetch();
  const cleanInit: RequestInit = {};
  if (init) {
    if (init.method) cleanInit.method = init.method;
    if (init.headers) cleanInit.headers = init.headers;
    if (init.body !== undefined) cleanInit.body = init.body;
    if (init.signal) cleanInit.signal = init.signal;
    if (init.redirect) cleanInit.redirect = init.redirect;
  }
  const res = await fetchFn(typeof url === 'string' || url instanceof URL ? url.toString() : url, cleanInit);
  return wrapResponse(res);
}

export const Response = globalThis.Response;
export function isRedirect(code: number): boolean {
  return [301, 302, 303, 307, 308].includes(code);
}
