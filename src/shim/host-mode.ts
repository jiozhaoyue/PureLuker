export type HostMode = 'pure' | 'host';

export const HOST_MODE_STORAGE_KEY = 'pureluker.host_mode';
export const HOST_MODE_QUERY_PARAM = 'pureluker';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function parseHostMode(raw: string | null | undefined): HostMode | null {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'host' || val === 'native' || val === 'off' || val === 'passthrough') return 'host';
  if (val === 'pure' || val === 'frontend' || val === 'on') return 'pure';
  return null;
}

/**
 * Resolve whether the injected shim runs as a pure-frontend runtime ("pure")
 * or steps aside completely for the same-origin host backend ("host").
 * Priority: URL escape hatch (?pureluker=host|pure) > localStorage > default ("pure").
 */
export function resolveHostMode(
  search = '',
  storage?: StorageLike | null,
  defaultMode: HostMode = 'pure',
): HostMode {
  try {
    const params = new URLSearchParams(search);
    const fromQuery = parseHostMode(params.get(HOST_MODE_QUERY_PARAM));
    if (fromQuery) return fromQuery;
  } catch {
    // ignore malformed query string
  }
  try {
    const fromStorage = parseHostMode(storage?.getItem(HOST_MODE_STORAGE_KEY));
    if (fromStorage) return fromStorage;
  } catch {
    // ignore storage access errors
  }
  return defaultMode;
}

export function resolveAssetBaseUrl(scriptSrc: string | null | undefined, locationHref = ''): string {
  try {
    if (scriptSrc) {
      const u = new URL(scriptSrc, locationHref || 'https://pureluker.local/');
      u.search = '';
      u.hash = '';
      u.pathname = u.pathname.replace(/[^/]*$/, '');
      return u.href;
    }
    if (locationHref) {
      const u = new URL(locationHref);
      u.search = '';
      u.hash = '';
      u.pathname = u.pathname.endsWith('/') ? u.pathname : u.pathname.replace(/[^/]*$/, '');
      return u.href;
    }
  } catch {
    // fallback below
  }
  return './';
}

export function resolveLazyChunkUrl(
  fileName: string,
  explicitUrl: string | null | undefined,
  assetBase: string | null | undefined,
  fallbackBase = './',
): string {
  if (explicitUrl && explicitUrl.trim()) return explicitUrl.trim();
  const base = (assetBase && assetBase.trim()) || (fallbackBase && fallbackBase.trim()) || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  try {
    if (/^https?:\/\//i.test(normalizedBase)) {
      return new URL(fileName, normalizedBase).href;
    }
  } catch {
    // fall through to relative join
  }
  return `${normalizedBase}${fileName}`;
}

export function resolveJustBashUrl(
  explicitUrl: string | null | undefined,
  assetBase: string | null | undefined,
  fallbackBase = './',
): string {
  return resolveLazyChunkUrl('just-bash.browser.js', explicitUrl, assetBase, fallbackBase);
}

export function resolveTiktokenUrl(
  explicitUrl: string | null | undefined,
  assetBase: string | null | undefined,
  fallbackBase = './',
): string {
  return resolveLazyChunkUrl('tiktoken.browser.js', explicitUrl, assetBase, fallbackBase);
}

export interface HostController {
  readonly mode: HostMode;
  readonly assetBase: string;
  readonly justBashUrl: string;
  readonly tiktokenUrl: string;
  switchTo(next: HostMode): void;
  toggle(): void;
}

export function createHostController(options: {
  mode: HostMode;
  assetBase: string;
  justBashUrl: string;
  tiktokenUrl?: string;
  storage?: StorageLike | null;
  reload?: () => void;
  getHref?: () => string;
  replaceUrl?: (nextUrl: string) => void;
}): HostController {
  const persistAndReload = (next: HostMode) => {
    try {
      options.storage?.setItem(HOST_MODE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    // Strip any ?pureluker=... escape parameter before reloading so localStorage takes effect cleanly
    try {
      if (options.getHref && options.replaceUrl) {
        const u = new URL(options.getHref());
        if (u.searchParams.has(HOST_MODE_QUERY_PARAM)) {
          u.searchParams.delete(HOST_MODE_QUERY_PARAM);
          options.replaceUrl(u.href);
        }
      }
    } catch {
      // ignore URL rewrite errors
    }
    options.reload?.();
  };

  return {
    mode: options.mode,
    assetBase: options.assetBase,
    justBashUrl: options.justBashUrl,
    tiktokenUrl: options.tiktokenUrl ?? resolveTiktokenUrl(null, options.assetBase),
    switchTo: persistAndReload,
    toggle: () => persistAndReload(options.mode === 'host' ? 'pure' : 'host'),
  };
}
