export type TiktokenEncoding = 'cl100k_base' | 'o200k_base' | 'p50k_base' | 'r50k_base';

interface TiktokenLike {
  encode(text: string): number[];
  decode(ids: number[]): string;
}

interface TiktokenModule {
  getEncoding(name: TiktokenEncoding): TiktokenLike;
}

const cache = new Map<TiktokenEncoding, TiktokenLike>();
let modulePromise: Promise<TiktokenModule> | null = null;

function resolveChunkUrl(): string {
  const g = globalThis as Record<string, unknown>;
  const base = typeof g.__PURELUKER_BASE_PATH__ === 'string' && g.__PURELUKER_BASE_PATH__
    ? g.__PURELUKER_BASE_PATH__
    : './';
  return `${base.endsWith('/') ? base : `${base}/`}tiktoken.browser.js`;
}

async function loadTiktokenModule(): Promise<TiktokenModule> {
  if (!modulePromise) {
    modulePromise = (async () => {
      if (typeof document !== 'undefined') {
        const runtimeImport = new Function('specifier', 'return import(specifier);') as (s: string) => Promise<TiktokenModule>;
        return await runtimeImport(resolveChunkUrl());
      }
      return (await import('js-tiktoken')) as unknown as TiktokenModule;
    })();
  }
  return modulePromise;
}

export function resolveEncodingName(tokenizerId?: string): TiktokenEncoding {
  const id = String(tokenizerId || '').toLowerCase();
  if (id.includes('o200k') || id.includes('gpt4o') || id.includes('gpt-4o') || id.includes('gpt-5')) {
    return 'o200k_base';
  }
  if (id.includes('p50k')) return 'p50k_base';
  if (id.includes('r50k') || id.includes('gpt2')) return 'r50k_base';
  return 'cl100k_base';
}

async function getCachedEncoding(enc: TiktokenEncoding): Promise<TiktokenLike> {
  let inst = cache.get(enc);
  if (!inst) {
    const mod = await loadTiktokenModule();
    inst = mod.getEncoding(enc);
    cache.set(enc, inst);
  }
  return inst;
}

export async function encodeExact(text: string, tokenizerId?: string): Promise<{
  ids: number[];
  count: number;
  chunks: string[];
  encoding: TiktokenEncoding;
  approximate: false;
}> {
  const encoding = resolveEncodingName(tokenizerId);
  const enc = await getCachedEncoding(encoding);
  const ids = enc.encode(String(text ?? ''));
  const chunks = ids.map((id) => enc.decode([id]));
  return {
    ids,
    count: ids.length,
    chunks,
    encoding,
    approximate: false,
  };
}

export async function decodeExact(ids: number[], tokenizerId?: string): Promise<{
  text: string;
  encoding: TiktokenEncoding;
  approximate: false;
}> {
  const encoding = resolveEncodingName(tokenizerId);
  const enc = await getCachedEncoding(encoding);
  return {
    text: enc.decode(ids),
    encoding,
    approximate: false,
  };
}
