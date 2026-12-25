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
  // Lightweight CJK + word/subword tokenizer estimate matching BPE token density
  const tokens = s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[^\s\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]{1,4}|\s+/g) || [];
  return tokens.map((_, idx) => idx + 1);
}

export function createTiktokenTokenizerForEncoding(_encodingName: string) {
  return {
    encode: (text: string) => estimateTokenIds(text),
    encode_ordinary: (text: string) => estimateTokenIds(text),
    decode: (tokens: ArrayLike<number>) => new TextEncoder().encode(String(tokens?.length ?? 0)),
    free: () => {},
  };
}

export function createTiktokenTokenizer(model: string) {
  return createTiktokenTokenizerForEncoding(getTiktokenEncodingName(model));
}
