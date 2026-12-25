interface JsTiktokenInstance {
  encode(text: string): number[];
  decode(tokens: number[]): string;
}

interface JsTiktokenModule {
  getEncoding(encoding: string): JsTiktokenInstance;
}

const encCache = new Map<string, JsTiktokenInstance>();
let modulePromise: Promise<JsTiktokenModule | null> | null = null;
let loadedModule: JsTiktokenModule | null = null;
const textEncoder = new TextEncoder();

export function getTiktokenEncodingName(model: string): string {
  const m = String(model || '').toLowerCase();
  if (m.includes('gpt-4o') || m.includes('o1') || m.includes('o3') || m.includes('o4') || m.includes('gpt-5')) {
    return 'o200k_base';
  }
  if (m.includes('gpt-4') || m.includes('gpt-3.5') || m.includes('text-embedding')) {
    return 'cl100k_base';
  }
  if (m.includes('davinci') || m.includes('curie') || m.includes('babbage') || m.includes('ada')) {
    return 'p50k_base';
  }
  return 'cl100k_base';
}

function estimateTokenIds(text: string): number[] {
  const s = String(text || '');
  if (!s) return [];
  // Lightweight CJK + word/subword estimate used only before the lazy js-tiktoken chunk finishes loading
  const tokens = s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[^\s\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]{1,4}|\s+/g) || [];
  return tokens.map((_, idx) => idx + 1);
}

function resolveLazyTiktokenUrl(): string | null {
  const g = globalThis as Record<string, any>;
  const explicit = g.__PURELUKER_HOST__?.tiktokenUrl || g.__PURELUKER_TIKTOKEN_URL__;
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  return null;
}

export function loadTiktokenModule(): Promise<JsTiktokenModule | null> {
  if (loadedModule) return Promise.resolve(loadedModule);
  if (modulePromise) return modulePromise;
  const url = resolveLazyTiktokenUrl();
  if (!url || (typeof location !== 'undefined' && location.protocol === 'file:')) {
    return Promise.resolve(null);
  }
  modulePromise = import(/* @vite-ignore */ url)
    .then((mod: any) => {
      if (mod && typeof mod.getEncoding === 'function') {
        loadedModule = mod as JsTiktokenModule;
        return loadedModule;
      }
      return null;
    })
    .catch(() => null);
  return modulePromise;
}

function getOrCreateRealEncoder(encodingName: string): JsTiktokenInstance | null {
  if (!loadedModule) {
    void loadTiktokenModule();
    return null;
  }
  let enc = encCache.get(encodingName);
  if (!enc) {
    try {
      enc = loadedModule.getEncoding(encodingName);
      encCache.set(encodingName, enc);
    } catch {
      return null;
    }
  }
  return enc;
}

export async function preloadTiktokenEncoding(modelOrEncoding: string): Promise<boolean> {
  const mod = await loadTiktokenModule();
  if (!mod) return false;
  const encodingName = modelOrEncoding.endsWith('_base')
    ? modelOrEncoding
    : getTiktokenEncodingName(modelOrEncoding);
  return getOrCreateRealEncoder(encodingName) !== null;
}

export function isTiktokenLoaded(): boolean {
  return loadedModule !== null;
}

export function createTiktokenTokenizerForEncoding(encodingName: string) {
  const normalized = String(encodingName || 'cl100k_base');
  // Kick off background lazy load without blocking the synchronous factory contract
  void loadTiktokenModule();
  return {
    name: normalized,
    encode: (text: string) => {
      const s = String(text || '');
      const real = getOrCreateRealEncoder(normalized);
      return real ? real.encode(s) : estimateTokenIds(s);
    },
    encode_ordinary: (text: string) => {
      const s = String(text || '');
      const real = getOrCreateRealEncoder(normalized);
      return real ? real.encode(s) : estimateTokenIds(s);
    },
    decode: (tokens: ArrayLike<number>) => {
      const real = getOrCreateRealEncoder(normalized);
      if (real) {
        return textEncoder.encode(real.decode(Array.from(tokens || [])));
      }
      return textEncoder.encode(String(tokens?.length ?? 0));
    },
    free: () => {},
  };
}

export function createTiktokenTokenizer(model: string) {
  return createTiktokenTokenizerForEncoding(getTiktokenEncodingName(model));
}
