export const URL = globalThis.URL;
export const URLSearchParams = globalThis.URLSearchParams;
export function fileURLToPath(u: string | URL): string {
  const str = typeof u === 'string' ? u : u.href;
  return str.startsWith('file://') ? decodeURIComponent(str.slice(7)) : str;
}
export function pathToFileURL(p: string): URL {
  return new URL(`file://${encodeURI(p.startsWith('/') ? p : `/${p}`)}`);
}
export function parse(urlStr: string, parseQueryString = false): Record<string, unknown> {
  try {
    const isRel = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(urlStr);
    const u = new URL(urlStr, 'http://localhost');
    let query: string | Record<string, string | string[]> | null = u.search ? u.search.slice(1) : null;
    if (parseQueryString) {
      const obj: Record<string, string | string[]> = {};
      u.searchParams.forEach((v, k) => {
        if (k in obj) { const prev = obj[k]; obj[k] = Array.isArray(prev) ? [...prev, v] : [prev, v]; }
        else obj[k] = v;
      });
      query = obj;
    }
    return {
      protocol: isRel ? null : u.protocol, slashes: !isRel, auth: null,
      host: isRel ? null : u.host, port: isRel ? null : (u.port || null),
      hostname: isRel ? null : u.hostname, hash: u.hash || null, search: u.search || null,
      query, pathname: u.pathname, path: `${u.pathname}${u.search}`,
      href: isRel ? `${u.pathname}${u.search}${u.hash}` : u.href,
    };
  } catch {
    return { pathname: urlStr, path: urlStr, href: urlStr, query: parseQueryString ? {} : null };
  }
}
export function format(u: string | URL | Record<string, unknown>): string {
  if (typeof u === 'string') return u;
  if (u instanceof URL) return u.href;
  return `${u.protocol ? `${u.protocol}//` : ''}${u.host || u.hostname || ''}${u.pathname || ''}${u.search || ''}${u.hash || ''}`;
}
export function resolve(from: string, to: string): string {
  return new URL(to, new URL(from, 'http://localhost')).pathname;
}
export default { URL, URLSearchParams, fileURLToPath, pathToFileURL, parse, format, resolve };
