import { Buffer } from 'buffer';
import { vfs } from '../../vfs/index.js';

export const JimpMime = {
  bmp: 'image/bmp',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  png: 'image/png',
  tiff: 'image/tiff',
  webp: 'image/webp',
};

export class JimpImage {
  bitmap: { width: number; height: number; data: Uint8Array };
  private _rawBytes: Uint8Array;
  private _mime: string;
  private _targetW: number | null = null;
  private _targetH: number | null = null;
  private _mode: 'resize' | 'cover' | 'contain' = 'resize';
  private _quality = 85;

  constructor(bytes: Uint8Array, width = 1, height = 1, mime = 'image/png') {
    this._rawBytes = bytes;
    this._mime = mime;
    this.bitmap = { width, height, data: new Uint8Array(Math.max(4, width * height * 4)) };
  }

  resize(opts: { w?: number; h?: number } | number, h?: number): this {
    if (typeof opts === 'number') { this._targetW = opts; this._targetH = h ?? null; }
    else { this._targetW = opts?.w ?? null; this._targetH = opts?.h ?? null; }
    this._mode = 'resize';
    return this;
  }

  cover(opts: { w: number; h: number }): this {
    this._targetW = opts.w;
    this._targetH = opts.h;
    this._mode = 'cover';
    return this;
  }

  contain(opts: { w: number; h: number }): this {
    this._targetW = opts.w;
    this._targetH = opts.h;
    this._mode = 'contain';
    return this;
  }

  crop(): this { return this; }
  rotate(): this { return this; }
  flip(): this { return this; }
  quality(q: number): this { this._quality = q; return this; }

  clone(): JimpImage {
    const copy = new JimpImage(new Uint8Array(this._rawBytes), this.bitmap.width, this.bitmap.height, this._mime);
    copy._targetW = this._targetW;
    copy._targetH = this._targetH;
    copy._mode = this._mode;
    copy._quality = this._quality;
    return copy;
  }

  async getBuffer(mime = 'image/png', opts?: { quality?: number }): Promise<Buffer> {
    const outMime = mime || this._mime || 'image/png';
    const q = (opts?.quality ?? this._quality) / 100;
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
      return Buffer.from(this._rawBytes);
    }
    try {
      const blob = new Blob([this._rawBytes as unknown as BlobPart], { type: this._mime });
      const bmp = await createImageBitmap(blob);
      const srcW = bmp.width || 1;
      const srcH = bmp.height || 1;
      let dstW = this._targetW ?? srcW;
      let dstH = this._targetH ?? srcH;
      if (this._targetW && !this._targetH) dstH = Math.max(1, Math.round((srcH * this._targetW) / srcW));
      else if (!this._targetW && this._targetH) dstW = Math.max(1, Math.round((srcW * this._targetH) / srcH));

      const canvas = new OffscreenCanvas(dstW, dstH);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (this._mode === 'cover') {
          const scale = Math.max(dstW / srcW, dstH / srcH);
          const sw = dstW / scale;
          const sh = dstH / scale;
          ctx.drawImage(bmp, (srcW - sw) / 2, (srcH - sh) / 2, sw, sh, 0, 0, dstW, dstH);
        } else {
          ctx.drawImage(bmp, 0, 0, dstW, dstH);
        }
      }
      bmp.close();
      const outBlob = await canvas.convertToBlob({ type: outMime, quality: outMime === 'image/jpeg' || outMime === 'image/webp' ? q : undefined });
      return Buffer.from(new Uint8Array(await outBlob.arrayBuffer()));
    } catch {
      return Buffer.from(this._rawBytes);
    }
  }

  async write(filePath: string): Promise<void> {
    const ext = filePath.toLowerCase();
    const mime = ext.endsWith('.jpg') || ext.endsWith('.jpeg') ? 'image/jpeg'
      : ext.endsWith('.webp') ? 'image/webp' : 'image/png';
    const buf = await this.getBuffer(mime);
    vfs.writeFileSync(filePath, buf);
  }
}

async function decodeImage(input: string | Uint8Array | ArrayBuffer): Promise<JimpImage> {
  const bytes = typeof input === 'string'
    ? new Uint8Array(vfs.readFileSync(input))
    : input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  let w = 1, h = 1;
  let mime = 'image/png';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) mime = 'image/jpeg';
  else if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49) mime = 'image/webp';
  else if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    mime = 'image/png';
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    w = dv.getUint32(16, false);
    h = dv.getUint32(20, false);
  }
  if (w <= 1 && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(new Blob([bytes as unknown as BlobPart], { type: mime }));
      w = bmp.width; h = bmp.height;
      bmp.close();
    } catch {}
  }
  return new JimpImage(bytes, w, h, mime);
}

export const Jimp = {
  read: decodeImage,
  fromBuffer: decodeImage,
  fromBitmap: (bm: { width: number; height: number; data: Uint8Array }) => new JimpImage(bm.data, bm.width, bm.height),
};

export default Jimp;
