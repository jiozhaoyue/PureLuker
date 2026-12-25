import { getEncoding, type Tiktoken, type TiktokenEncoding } from 'js-tiktoken';

const cache = new Map<TiktokenEncoding, Tiktoken>();

export function resolveEncodingName(tokenizerId?: string): TiktokenEncoding {
  const id = String(tokenizerId || '').toLowerCase();
  if (id.includes('o200k') || id.includes('gpt4o') || id.includes('gpt-4o') || id.includes('gpt-5')) {
    return 'o200k_base';
  }
  if (id.includes('p50k')) return 'p50k_base';
  if (id.includes('r50k') || id.includes('gpt2')) return 'r50k_base';
  return 'cl100k_base';
}

function getCachedEncoding(enc: TiktokenEncoding): Tiktoken {
  let inst = cache.get(enc);
  if (!inst) {
    inst = getEncoding(enc);
    cache.set(enc, inst);
  }
  return inst;
}

export function encodeExact(text: string, tokenizerId?: string): {
  ids: number[];
  count: number;
  chunks: string[];
  encoding: TiktokenEncoding;
  approximate: false;
} {
  const encoding = resolveEncodingName(tokenizerId);
  const enc = getCachedEncoding(encoding);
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

export function decodeExact(ids: number[], tokenizerId?: string): {
  text: string;
  encoding: TiktokenEncoding;
  approximate: false;
} {
  const encoding = resolveEncodingName(tokenizerId);
  const enc = getCachedEncoding(encoding);
  return {
    text: enc.decode(ids),
    encoding,
    approximate: false,
  };
}
