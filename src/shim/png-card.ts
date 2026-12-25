import extractChunks from 'png-chunks-extract';
import encodeChunks from 'png-chunks-encode';
import pngChunkText from 'png-chunk-text';

// Valid 1x1 RGBA PNG verified by png-chunks-extract CRC check (used when no avatar PNG is stored).
const FALLBACK_1X1_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 4, 0, 0, 0, 181, 28, 12, 2,
  0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 100, 248, 15, 0, 1, 5, 1, 1, 39, 24, 227, 102,
  0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const PNG_SIGNATURE = FALLBACK_1X1_PNG.subarray(0, 8);

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeBase64Utf8(b64: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(b64, 'base64').toString('utf8');
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function extractCharacterFromPng(bytes: Uint8Array): Record<string, unknown> | null {
  if (!isPngBytes(bytes)) return null;
  try {
    const chunks = extractChunks(bytes);
    const textChunks = new Map<string, string>();
    for (const chunk of chunks) {
      if (chunk.name !== 'tEXt') continue;
      const decoded = pngChunkText.decode(chunk.data);
      if (decoded?.keyword) {
        textChunks.set(decoded.keyword.toLowerCase(), decoded.text);
      }
    }
    const rawB64 = textChunks.get('ccv3') ?? textChunks.get('chara');
    if (!rawB64) return null;
    const parsed = JSON.parse(decodeBase64Utf8(rawB64.trim()));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

export function embedCharacterInPng(
  character: Record<string, unknown>,
  basePng?: Uint8Array | null,
): Uint8Array {
  const source = basePng && isPngBytes(basePng) ? basePng : FALLBACK_1X1_PNG;
  const b64 = encodeBase64Utf8(JSON.stringify(character));
  const chunks = extractChunks(source).filter((chunk) => {
    if (chunk.name !== 'tEXt') return true;
    try {
      const kw = pngChunkText.decode(chunk.data).keyword.toLowerCase();
      return kw !== 'chara' && kw !== 'ccv3';
    } catch {
      return true;
    }
  });
  const charaChunk = pngChunkText.encode('chara', b64);
  const ccv3Chunk = pngChunkText.encode('ccv3', b64);
  const iendIndex = chunks.findIndex((c) => c.name === 'IEND');
  if (iendIndex >= 0) {
    chunks.splice(iendIndex, 0, charaChunk, ccv3Chunk);
  } else {
    chunks.push(charaChunk, ccv3Chunk);
  }
  return new Uint8Array(encodeChunks(chunks));
}
