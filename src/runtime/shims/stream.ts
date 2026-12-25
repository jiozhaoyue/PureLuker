import { EventEmitter } from 'events';
import { Buffer } from 'buffer';

export function Stream(this: any): void {
  if (this) EventEmitter.call(this);
}
Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Stream, EventEmitter);

Stream.prototype.pipe = function pipe(dest: any, options?: { end?: boolean }) {
  const shouldEnd = options?.end !== false;
  const onData = (chunk: any) => { dest.write(chunk); };
  const onEnd = () => { if (shouldEnd) dest.end(); };
  const onError = (err: Error) => { dest.emit('error', err); };
  this.on('data', onData);
  this.once('end', onEnd);
  this.on('error', onError);
  if (typeof this.resume === 'function') this.resume();
  return dest;
};

export class Readable extends (Stream as any as { new (): EventEmitter & { pipe: any } }) {
  readable = true;
  readableEnded = false;
  destroyed = false;
  private _buffer: any[] = [];
  private _flowing = false;
  private _ended = false;
  private _readFn?: (size: number) => void;

  constructor(opts?: { read?: (this: Readable, size: number) => void; objectMode?: boolean }) {
    super();
    if (opts?.read) this._readFn = opts.read.bind(this);
  }

  _read(_size: number): void {
    if (this._readFn) this._readFn(_size);
  }

  push(chunk: any, encoding?: BufferEncoding): boolean {
    if (chunk === null) {
      this._ended = true;
      if (this._flowing && this._buffer.length === 0) this._emitEnd();
      return false;
    }
    const data = typeof chunk === 'string' ? Buffer.from(chunk, encoding || 'utf8') : chunk;
    if (this._flowing) this.emit('data', data);
    else { this._buffer.push(data); this.emit('readable'); }
    return true;
  }

  private _emitEnd(): void {
    if (this.readableEnded) return;
    this.readableEnded = true;
    this.readable = false;
    queueMicrotask(() => { this.emit('end'); this.emit('close'); });
  }

  read(): any {
    if (this._buffer.length > 0) {
      const item = this._buffer.shift();
      if (this._buffer.length === 0 && this._ended) this._emitEnd();
      return item;
    }
    if (this._ended) this._emitEnd();
    return null;
  }

  resume(): this {
    this._flowing = true;
    queueMicrotask(() => {
      this._read(16384);
      while (this._flowing && this._buffer.length > 0) this.emit('data', this._buffer.shift());
      if (this._ended && this._buffer.length === 0) this._emitEnd();
    });
    return this;
  }

  pause(): this { this._flowing = false; return this; }

  override on(event: string | symbol, listener: (...args: any[]) => void): this {
    super.on(event, listener);
    if (event === 'data') this.resume();
    return this;
  }

  setEncoding(_enc: string): this { return this; }
  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.readable = false;
    if (err) this.emit('error', err);
    this.emit('close');
    return this;
  }

  async *[Symbol.asyncIterator](): AsyncIterableIterator<any> {
    const queue: any[] = [];
    let done = this.readableEnded;
    let error: Error | null = null;
    let notify: (() => void) | null = null;
    const wake = () => { if (notify) { const n = notify; notify = null; n(); } };
    this.on('data', (c) => { queue.push(c); wake(); });
    this.once('end', () => { done = true; wake(); });
    this.once('error', (e) => { error = e; done = true; wake(); });
    while (true) {
      if (queue.length > 0) { yield queue.shift(); continue; }
      if (error) throw error;
      if (done) return;
      await new Promise<void>((r) => { notify = r; });
    }
  }

  static from(iterable: any): Readable {
    const r = new Readable();
    queueMicrotask(async () => {
      try {
        if (typeof iterable === 'string' || iterable instanceof Uint8Array) r.push(iterable);
        else if (iterable && typeof iterable[Symbol.asyncIterator] === 'function') { for await (const c of iterable) r.push(c); }
        else if (iterable && typeof iterable[Symbol.iterator] === 'function') { for (const c of iterable) r.push(c); }
        r.push(null);
      } catch (err) { r.destroy(err as Error); }
    });
    return r;
  }

  static fromWeb(webStream: ReadableStream<Uint8Array>): Readable {
    const r = new Readable();
    const reader = webStream.getReader();
    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) r.push(Buffer.from(value));
        }
        r.push(null);
      } catch (err) { r.destroy(err as Error); }
    })();
    return r;
  }

  static toWeb(nodeStream: Readable): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        nodeStream.on('data', (chunk: any) => {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        });
        nodeStream.once('end', () => { try { controller.close(); } catch {} });
        nodeStream.once('error', (err) => { try { controller.error(err); } catch {} });
      },
      cancel() { nodeStream.destroy(); },
    });
  }
}

export class Writable extends (Stream as any as { new (): EventEmitter & { pipe: any } }) {
  writable = true;
  writableEnded = false;
  writableFinished = false;
  destroyed = false;
  private _writeFn?: (chunk: any, encoding: string, cb: (err?: Error | null) => void) => void;
  private _finalFn?: (cb: (err?: Error | null) => void) => void;

  constructor(opts?: {
    write?: (this: Writable, chunk: any, encoding: string, cb: (err?: Error | null) => void) => void;
    final?: (this: Writable, cb: (err?: Error | null) => void) => void;
  }) {
    super();
    if (opts?.write) this._writeFn = opts.write.bind(this);
    if (opts?.final) this._finalFn = opts.final.bind(this);
  }

  _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
    if (this._writeFn) this._writeFn(chunk, encoding, cb);
    else cb();
  }

  write(chunk: any, encodingOrCb?: any, maybeCb?: any): boolean {
    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
    const cb = typeof encodingOrCb === 'function' ? encodingOrCb : maybeCb;
    this._write(chunk, encoding, (err) => { if (err) this.emit('error', err); cb?.(err); });
    return true;
  }

  end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (this.writableEnded) return this;
    let cb: any = maybeCb;
    if (typeof chunkOrCb === 'function') cb = chunkOrCb;
    else if (chunkOrCb !== undefined && chunkOrCb !== null) {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
      if (typeof encodingOrCb === 'function') cb = encodingOrCb;
      this.write(chunkOrCb, enc);
    }
    this.writableEnded = true;
    const finish = (err?: Error | null) => {
      if (err) this.emit('error', err);
      this.writableFinished = true;
      this.writable = false;
      this.emit('finish');
      this.emit('close');
      cb?.();
    };
    if (this._finalFn) this._finalFn(finish);
    else finish();
    return this;
  }

  cork(): void {}
  uncork(): void {}
  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.writable = false;
    if (err) this.emit('error', err);
    this.emit('close');
    return this;
  }
}

export class Duplex extends Readable {
  writable = true;
  writableEnded = false;
  writableFinished = false;
  private _writeFn?: (chunk: any, encoding: string, cb: (err?: Error | null) => void) => void;
  private _finalFn?: (cb: (err?: Error | null) => void) => void;

  constructor(opts?: any) {
    super(opts);
    if (opts?.write) this._writeFn = opts.write.bind(this);
    if (opts?.final) this._finalFn = opts.final.bind(this);
  }

  _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
    if (this._writeFn) this._writeFn(chunk, encoding, cb);
    else cb();
  }

  write(chunk: any, encodingOrCb?: any, maybeCb?: any): boolean {
    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
    const cb = typeof encodingOrCb === 'function' ? encodingOrCb : maybeCb;
    this._write(chunk, encoding, (err) => { if (err) this.emit('error', err); cb?.(err); });
    return true;
  }

  end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (this.writableEnded) return this;
    let cb: any = maybeCb;
    if (typeof chunkOrCb === 'function') cb = chunkOrCb;
    else if (chunkOrCb !== undefined && chunkOrCb !== null) {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
      if (typeof encodingOrCb === 'function') cb = encodingOrCb;
      this.write(chunkOrCb, enc);
    }
    this.writableEnded = true;
    const finish = (err?: Error | null) => {
      if (err) this.emit('error', err);
      this.writableFinished = true;
      this.writable = false;
      this.emit('finish');
      cb?.();
    };
    if (this._finalFn) this._finalFn(finish);
    else finish();
    return this;
  }
}

export class Transform extends Duplex {
  private _transformFn?: (chunk: any, encoding: string, cb: (err?: Error | null, data?: any) => void) => void;
  private _flushFn?: (cb: (err?: Error | null, data?: any) => void) => void;

  constructor(opts?: {
    transform?: (this: Transform, chunk: any, encoding: string, cb: (err?: Error | null, data?: any) => void) => void;
    flush?: (this: Transform, cb: (err?: Error | null, data?: any) => void) => void;
  }) {
    super();
    if (opts?.transform) this._transformFn = opts.transform.bind(this);
    if (opts?.flush) this._flushFn = opts.flush.bind(this);
  }

  override _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
    const done = (err?: Error | null, data?: any) => {
      if (data !== undefined && data !== null) this.push(data);
      cb(err);
    };
    if (this._transformFn) this._transformFn(chunk, encoding, done);
    else { this.push(chunk); cb(); }
  }

  override end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this {
    if (this.writableEnded) return this;
    let cb: any = maybeCb;
    if (typeof chunkOrCb === 'function') cb = chunkOrCb;
    else if (chunkOrCb !== undefined && chunkOrCb !== null) {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
      if (typeof encodingOrCb === 'function') cb = encodingOrCb;
      this.write(chunkOrCb, enc);
    }
    this.writableEnded = true;
    const finish = (err?: Error | null, data?: any) => {
      if (err) this.emit('error', err);
      if (data !== undefined && data !== null) this.push(data);
      this.push(null);
      this.writableFinished = true;
      this.writable = false;
      this.emit('finish');
      cb?.();
    };
    if (this._flushFn) this._flushFn(finish);
    else finish();
    return this;
  }
}

export class PassThrough extends Transform {}

export function pipeline(...args: any[]): any {
  const maybeCb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
  const streams = Array.isArray(args[0]) ? args[0] : args;
  const p = new Promise<void>((resolve, reject) => {
    if (streams.length < 2) { resolve(); return; }
    let current = streams[0];
    for (let i = 1; i < streams.length; i++) current = current.pipe(streams[i]);
    const last = streams[streams.length - 1];
    const onDone = () => resolve();
    const onErr = (err: Error) => reject(err);
    for (const s of streams) s.once('error', onErr);
    last.once('finish', onDone);
    last.once('end', onDone);
  });
  if (maybeCb) { p.then(() => maybeCb(null), (err) => maybeCb(err)); return streams[streams.length - 1]; }
  return p;
}

export function finished(stream: any, optsOrCb?: any, maybeCb?: any): any {
  const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
  const p = new Promise<void>((resolve, reject) => {
    if (stream.writableFinished || stream.readableEnded || stream.destroyed) { resolve(); return; }
    stream.once('finish', () => resolve());
    stream.once('end', () => resolve());
    stream.once('close', () => resolve());
    stream.once('error', (err: Error) => reject(err));
  });
  if (cb) { p.then(() => cb(null), (e) => cb(e)); return () => {}; }
  return p;
}

export const promises = { pipeline, finished };
export default Object.assign(Stream, { Stream, Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished, promises });
