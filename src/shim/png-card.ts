// Zero-dependency pure-TypeScript PNG tEXt chunk codec for Character Card V2/V3 (chara / ccv3).

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// Minimal valid 1x1 dark RGBA PNG (#1a1a1e) used when exporting a character with no stored avatar PNG.
const FALLBACK_1X1_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
  0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 100, 98, 100, 248, 15, 0, 1, 61, 1, 56, 224, 198, 244, 215,
  0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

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
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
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

function buildTextChunk(keyword: string, text: string): Uint8Array {
  const keyBytes = new TextEncoder().encode(keyword);
  const textBytes = new TextEncoder().encode(text);
  const dataLen = keyBytes.length + 1 + textBytes.length;
  const chunk = new Uint8Array(4 + 4 + dataLen + 4);
  writeUint32BE(chunk, 0, dataLen);
  chunk[4] = 0x74; // t
  chunk[5] = 0x45; // E
  chunk[6] = 0x58; // X
  chunk[7] = 0x74; // t
  chunk.set(keyBytes, 8);
  chunk[8 + keyBytes.length] = 0;
  chunk.set(textBytes, 8 + keyBytes.length + 1);
  const crc = crc32(chunk.subarray(4, 8 + dataLen));
  writeUint32BE(chunk, 8 + dataLen, crc);
  return chunk;
}

export function extractCharacterFromPng(bytes: Uint8Array): Record<string, unknown> | null {
  if (!isPngBytes(bytes)) return null;
  const textChunks = new Map<string, string>();
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'tEXt') {
      const data = bytes.subarray(dataStart, dataEnd);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const keyword = new TextDecoder('latin1').decode(data.subarray(0, nul)).toLowerCase();
        const value = new TextDecoder('latin1').decode(data.subarray(nul + 1));
        textChunks.set(keyword, value);
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }

  const rawB64 = textChunks.get('ccv3') ?? textChunks.get('chara');
  if (!rawB64) return null;
  try {
    const json = decodeBase64Utf8(rawB64.trim());
    const parsed = JSON.parse(json);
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
  const payload = JSON.stringify(character);
  const b64 = encodeBase64Utf8(payload);
  const charaChunk = buildTextChunk('chara', b64);
  const ccv3Chunk = buildTextChunk('ccv3', b64);

  const kept: Uint8Array[] = [PNG_SIGNATURE];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= source.length) {
    const length = readUint32BE(source, offset);
    const type = String.fromCharCode(
      source[offset + 4],
      source[offset + 5],
      source[offset + 6],
      source[offset + 7],
    );
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > source.length) break;

    if (type === 'tEXt') {
      const data = source.subarray(offset + 8, offset + 8 + length);
      const nul = data.indexOf(0);
      const kw = nul > 0 ? new TextDecoder('latin1').decode(data.subarray(0, nul)).toLowerCase() : '';
      if (kw === 'chara' || kw === 'ccv3') {
        offset = chunkEnd;
        continue;
      }
    }

    if (type === 'IEND' && !inserted) {
      kept.push(charaChunk, ccv3Chunk);
      inserted = true;
    }
    kept.push(source.subarray(offset, chunkEnd));
    offset = chunkEnd;
    if (type === 'IEND') break;
  }

  if (!inserted) {
    kept.push(charaChunk, ccv3Chunk);
  }

  const totalLen = kept.reduce((acc, part) => acc + part.length, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of kept) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}
