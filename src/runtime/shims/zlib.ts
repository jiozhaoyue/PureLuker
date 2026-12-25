import { Buffer } from 'buffer';
import {
  gzipSync as fGzipSync, gunzipSync as fGunzipSync,
  zlibSync as fDeflateSync, unzlibSync as fInflateSync,
  deflateSync as fDeflateRawSync, inflateSync as fInflateRawSync,
} from 'fflate';
import { Transform } from './stream.js';

function toU8(input: string | Uint8Array | ArrayBufferView): Uint8Array {
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  if (input instanceof Uint8Array) return input;
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}
export function gzipSync(buf: string | Uint8Array): Buffer { return Buffer.from(fGzipSync(toU8(buf))); }
export function gunzipSync(buf: string | Uint8Array): Buffer { return Buffer.from(fGunzipSync(toU8(buf))); }
export function deflateSync(buf: string | Uint8Array): Buffer { return Buffer.from(fDeflateSync(toU8(buf))); }
export function inflateSync(buf: string | Uint8Array): Buffer { return Buffer.from(fInflateSync(toU8(buf))); }
export function deflateRawSync(buf: string | Uint8Array): Buffer { return Buffer.from(fDeflateRawSync(toU8(buf))); }
export function inflateRawSync(buf: string | Uint8Array): Buffer { return Buffer.from(fInflateRawSync(toU8(buf))); }
export function unzipSync(buf: string | Uint8Array): Buffer {
  const u8 = toU8(buf);
  return (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) ? gunzipSync(u8) : inflateSync(u8);
}
function wrapAsync(syncFn: (b: Uint8Array) => Buffer) {
  return (buf: string | Uint8Array, optsOrCb: any, maybeCb?: any) => {
    const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
    try { const res = syncFn(toU8(buf)); queueMicrotask(() => cb?.(null, res)); }
    catch (err) { queueMicrotask(() => cb?.(err)); }
  };
}
export const gzip = wrapAsync(gzipSync);
export const gunzip = wrapAsync(gunzipSync);
export const deflate = wrapAsync(deflateSync);
export const inflate = wrapAsync(inflateSync);
export const deflateRaw = wrapAsync(deflateRawSync);
export const inflateRaw = wrapAsync(inflateRawSync);
export const unzip = wrapAsync(unzipSync);

class ZlibTransform extends Transform {
  private _chunks: Uint8Array[] = [];
  private _fn: (b: Uint8Array) => Buffer;
  constructor(fn: (b: Uint8Array) => Buffer, _opts?: any) {
    super();
    this._fn = fn;
  }
  override _write(chunk: any, _enc: string, cb: (err?: Error | null) => void): void {
    this._chunks.push(toU8(chunk));
    cb();
  }
  override end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (chunkOrCb !== undefined && chunkOrCb !== null && typeof chunkOrCb !== 'function') {
      this._chunks.push(toU8(chunkOrCb));
      chunkOrCb = typeof encodingOrCb === 'function' ? encodingOrCb : maybeCb;
    }
    try {
      const all = Buffer.concat(this._chunks);
      if (all.length) this.push(this._fn(all));
    } catch (err) {
      this.emit('error', err);
    }
    return super.end(typeof chunkOrCb === 'function' ? chunkOrCb : undefined);
  }
}

export class Gzip extends ZlibTransform { constructor(opts?: any) { super(gzipSync, opts); } }
export class Gunzip extends ZlibTransform { constructor(opts?: any) { super(gunzipSync, opts); } }
export class Deflate extends ZlibTransform { constructor(opts?: any) { super(deflateSync, opts); } }
export class Inflate extends ZlibTransform { constructor(opts?: any) { super(inflateSync, opts); } }
export class DeflateRaw extends ZlibTransform { constructor(opts?: any) { super(deflateRawSync, opts); } }
export class InflateRaw extends ZlibTransform { constructor(opts?: any) { super(inflateRawSync, opts); } }
export class Unzip extends ZlibTransform { constructor(opts?: any) { super(unzipSync, opts); } }

export const createGzip = (opts?: any) => new Gzip(opts);
export const createGunzip = (opts?: any) => new Gunzip(opts);
export const createDeflate = (opts?: any) => new Deflate(opts);
export const createInflate = (opts?: any) => new Inflate(opts);
export const createDeflateRaw = (opts?: any) => new DeflateRaw(opts);
export const createInflateRaw = (opts?: any) => new InflateRaw(opts);
export const createUnzip = (opts?: any) => new Unzip(opts);

export function crc32(data: string | Uint8Array, value = 0): number {
  const bytes = toU8(data);
  let crc = (value ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 3988292384 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export const constants = { Z_NO_FLUSH: 0, Z_SYNC_FLUSH: 2, Z_FINISH: 4, Z_DEFAULT_COMPRESSION: -1, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9 };
export default {
  gzipSync, gunzipSync, deflateSync, inflateSync, deflateRawSync, inflateRawSync, unzipSync,
  gzip, gunzip, deflate, inflate, deflateRaw, inflateRaw, unzip,
  Gzip, Gunzip, Deflate, Inflate, DeflateRaw, InflateRaw, Unzip,
  createGzip, createGunzip, createDeflate, createInflate, createDeflateRaw, createInflateRaw, createUnzip,
  crc32, constants,
};
