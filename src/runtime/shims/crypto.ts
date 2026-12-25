import { Buffer } from 'buffer';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { sha1, md5 } from '@noble/hashes/legacy.js';
import { hmac } from '@noble/hashes/hmac.js';
import { scrypt as nobleScrypt } from '@noble/hashes/scrypt.js';
import { pbkdf2 as noblePbkdf2 } from '@noble/hashes/pbkdf2.js';

function getHashFn(alg: string): (data: Uint8Array) => Uint8Array {
  const a = alg.toLowerCase().replace(/-/g, '');
  if (a === 'sha256') return sha256;
  if (a === 'sha512') return sha512;
  if (a === 'sha1') return sha1;
  if (a === 'md5') return md5;
  return sha256;
}

function toBytes(data: string | Uint8Array | ArrayBufferView, encoding?: BufferEncoding): Uint8Array {
  if (typeof data === 'string') return Buffer.from(data, encoding || 'utf8');
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export function createHash(algorithm: string) {
  const chunks: Uint8Array[] = [];
  const hashFn = getHashFn(algorithm);
  return {
    update(data: string | Uint8Array, encoding?: BufferEncoding) {
      chunks.push(toBytes(data, encoding));
      return this;
    },
    digest(encoding?: BufferEncoding): any {
      const res = Buffer.from(hashFn(Buffer.concat(chunks)));
      return encoding ? res.toString(encoding) : res;
    },
  };
}

export function createHmac(algorithm: string, key: string | Uint8Array) {
  const chunks: Uint8Array[] = [];
  const a = algorithm.toLowerCase().replace(/-/g, '');
  const hashObj = a === 'sha512' ? sha512 : a === 'sha1' ? sha1 : sha256;
  const keyBytes = toBytes(key);
  return {
    update(data: string | Uint8Array, encoding?: BufferEncoding) {
      chunks.push(toBytes(data, encoding));
      return this;
    },
    digest(encoding?: BufferEncoding): any {
      const res = Buffer.from(hmac(hashObj, keyBytes, Buffer.concat(chunks)));
      return encoding ? res.toString(encoding) : res;
    },
  };
}

export function randomBytes(size: number, cb?: (err: Error | null, buf: Buffer) => void): Buffer {
  const buf = Buffer.alloc(size);
  if (globalThis.crypto?.getRandomValues) {
    for (let off = 0; off < size; off += 65536) {
      globalThis.crypto.getRandomValues(buf.subarray(off, Math.min(off + 65536, size)));
    }
  } else {
    for (let i = 0; i < size; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  if (cb) queueMicrotask(() => cb(null, buf));
  return buf;
}

export function randomUUID(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function randomInt(min: number, max?: number): number {
  const lo = max === undefined ? 0 : min;
  const hi = max === undefined ? min : max;
  const span = Math.max(1, hi - lo);
  const b = randomBytes(4);
  const val = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  return lo + (val % span);
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function scryptSync(
  password: string | Uint8Array,
  salt: string | Uint8Array,
  keylen: number,
  options?: { N?: number; cost?: number; r?: number; blockSize?: number; p?: number; parallelization?: number },
): Buffer {
  const N = options?.N || options?.cost || 16384;
  const r = options?.r || options?.blockSize || 8;
  const p = options?.p || options?.parallelization || 1;
  return Buffer.from(nobleScrypt(toBytes(password), toBytes(salt), { N, r, p, dkLen: keylen }));
}

export function scrypt(password: string | Uint8Array, salt: string | Uint8Array, keylen: number, optsOrCb: any, maybeCb?: any): void {
  const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
  const opts = typeof optsOrCb === 'function' ? undefined : optsOrCb;
  queueMicrotask(() => {
    try { cb?.(null, scryptSync(password, salt, keylen, opts)); }
    catch (err) { cb?.(err); }
  });
}

export function pbkdf2Sync(password: string | Uint8Array, salt: string | Uint8Array, iterations: number, keylen: number, digest: string): Buffer {
  const a = (digest || 'sha256').toLowerCase().replace(/-/g, '');
  const hashObj = a === 'sha512' ? sha512 : a === 'sha1' ? sha1 : sha256;
  return Buffer.from(noblePbkdf2(hashObj, toBytes(password), toBytes(salt), { c: iterations, dkLen: keylen }));
}

export function pbkdf2(password: string | Uint8Array, salt: string | Uint8Array, iterations: number, keylen: number, digest: string, cb: any): void {
  queueMicrotask(() => {
    try { cb?.(null, pbkdf2Sync(password, salt, iterations, keylen, digest)); }
    catch (err) { cb?.(err); }
  });
}

export const webcrypto = globalThis.crypto;
export function getRandomValues<T extends ArrayBufferView>(arr: T): T {
  return globalThis.crypto.getRandomValues(arr);
}
export function getHashes(): string[] { return ['md5', 'sha1', 'sha256', 'sha512']; }

export default {
  createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual,
  scryptSync, scrypt, pbkdf2Sync, pbkdf2, webcrypto, getRandomValues, getHashes,
};

export function createCipheriv() {
  throw new Error('PureLuker browser runtime: synchronous createCipheriv is unavailable (S3 sync encryption requires native backend).');
}
export function createDecipheriv() {
  throw new Error('PureLuker browser runtime: synchronous createDecipheriv is unavailable (S3 sync encryption requires native backend).');
}
