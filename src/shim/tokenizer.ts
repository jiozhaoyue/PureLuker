import { resolveTiktokenUrl } from './host-mode.js';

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
  // Single-file edition stores embedded optional chunks in __PL_SINGLEFILE_VFS__ when present
  const sfVfs = g.__PL_SINGLEFILE_VFS__ as Map<string, { mime: string; bytes: Uint8Array; blobUrl: string | null }> | undefined;
  if (sfVfs && typeof sfVfs.get === 'function') {
    const rec = sfVfs.get('tiktoken.browser.js');
    if (rec) {
      if (!rec.blobUrl) {
        rec.blobUrl = URL.createObjectURL(new Blob([new Uint8Array(rec.bytes)], { type: rec.mime || 'application/javascript' }));
      }
      return rec.blobUrl;
    }
  }
  return resolveTiktokenUrl(
    typeof g.__PURELUKER_TIKTOKEN_URL__ === 'string' ? g.__PURELUKER_TIKTOKEN_URL__ : null,
    typeof g.__PURELUKER_ASSET_BASE__ === 'string' ? g.__PURELUKER_ASSET_BASE__ : null,
    typeof g.__PURELUKER_BASE_PATH__ === 'string' ? g.__PURELUKER_BASE_PATH__ : './',
  );
}

async function loadTiktokenModule(): Promise<TiktokenModule> {
  if (!modulePromise) {
    modulePromise = (async () => {
      if (typeof document !== 'undefined') {
        const runtimeImport = new Function('specifier', 'return import(specifier);') as (s: string) => Promise<TiktokenModule>;
        return await runtimeImport(resolveChunkUrl());
      }
      return (await import('js-tiktoken')) as unknown as TiktokenModule;
    })().catch((err) => {
      modulePromise = null;
      throw err;
    });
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
