export const sep = '/';
export const delimiter = ':';

function normalizeArray(parts: string[], allowAboveRoot: boolean): string[] {
  const res: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || p === '.') continue;
    if (p === '..') {
      if (res.length && res[res.length - 1] !== '..') res.pop();
      else if (allowAboveRoot) res.push('..');
    } else {
      res.push(p);
    }
  }
  return res;
}

export function isAbsolute(p: string): boolean {
  return typeof p === 'string' && p.length > 0 && p.charCodeAt(0) === 47;
}

export function normalize(p: string): string {
  if (!p) return '.';
  const cleaned = p.replace(/\\/g, '/');
  const isAbs = isAbsolute(cleaned);
  const trailingSlash = cleaned.endsWith('/');
  let out = normalizeArray(cleaned.split('/'), !isAbs).join('/');
  if (!out && !isAbs) out = '.';
  if (out && trailingSlash && !out.endsWith('/')) out += '/';
  return (isAbs ? '/' : '') + out;
}

export function join(...paths: string[]): string {
  if (paths.length === 0) return '.';
  const joined = paths.filter((p) => typeof p === 'string' && p.length > 0).join('/');
  return joined ? normalize(joined) : '.';
}

export function resolve(...paths: string[]): string {
  let resolvedPath = '';
  let resolvedAbsolute = false;
  for (let i = paths.length - 1; i >= -1 && !resolvedAbsolute; i--) {
    const p = i >= 0 ? paths[i] : (typeof process !== 'undefined' && process.cwd ? process.cwd() : '/app');
    if (typeof p !== 'string' || !p) continue;
    const cleaned = p.replace(/\\/g, '/');
    resolvedPath = cleaned + '/' + resolvedPath;
    resolvedAbsolute = cleaned.charCodeAt(0) === 47;
  }
  resolvedPath = normalizeArray(resolvedPath.split('/'), !resolvedAbsolute).join('/');
  return ((resolvedAbsolute ? '/' : '') + resolvedPath) || '.';
}

export function dirname(p: string): string {
  if (!p) return '.';
  const cleaned = p.replace(/\\/g, '/');
  const hasRoot = cleaned.charCodeAt(0) === 47;
  let end = -1;
  let matchedSlash = true;
  for (let i = cleaned.length - 1; i >= 1; i--) {
    if (cleaned.charCodeAt(i) === 47) {
      if (!matchedSlash) { end = i; break; }
    } else {
      matchedSlash = false;
    }
  }
  if (end === -1) return hasRoot ? '/' : '.';
  if (hasRoot && end === 1) return '//';
  return cleaned.slice(0, end);
}

export function basename(p: string, ext?: string): string {
  if (!p) return '';
  const cleaned = p.replace(/\\/g, '/');
  let end = cleaned.length;
  while (end > 0 && cleaned.charCodeAt(end - 1) === 47) end--;
  if (end === 0) return '';
  let start = end - 1;
  while (start >= 0 && cleaned.charCodeAt(start) !== 47) start--;
  let base = cleaned.slice(start + 1, end);
  if (ext && base.endsWith(ext) && base.length > ext.length) {
    base = base.slice(0, base.length - ext.length);
  }
  return base;
}

export function extname(p: string): string {
  const base = basename(p);
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx);
}

export function relative(from: string, to: string): string {
  if (from === to) return '';
  const f = resolve(from);
  const t = resolve(to);
  if (f === t) return '';
  const fromParts = f.split('/').filter(Boolean);
  const toParts = t.split('/').filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) i++;
  return [...fromParts.slice(i).map(() => '..'), ...toParts.slice(i)].join('/');
}

export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string } {
  const cleaned = (p || '').replace(/\\/g, '/');
  const root = isAbsolute(cleaned) ? '/' : '';
  const dir = dirname(cleaned);
  const base = basename(cleaned);
  const ext = extname(cleaned);
  const name = ext ? base.slice(0, base.length - ext.length) : base;
  return { root, dir: dir === '.' && !cleaned.startsWith('.') ? '' : dir, base, ext, name };
}

export function format(obj: { root?: string; dir?: string; base?: string; ext?: string; name?: string }): string {
  const dir = obj.dir || obj.root || '';
  const base = obj.base || `${obj.name || ''}${obj.ext || ''}`;
  if (!dir) return base;
  return dir === obj.root ? `${dir}${base}` : `${dir}/${base}`;
}

export function toNamespacedPath(p: string): string { return p; }

export const posix: any = {
  sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format, toNamespacedPath,
};
posix.posix = posix;
export const win32 = posix;
export default { ...posix, posix, win32 };
