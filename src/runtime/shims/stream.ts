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
  if (!this._pipeEntries) this._pipeEntries = [];
  this._pipeEntries.push({ dest, onData, onEnd, onError });
  if (typeof dest.emit === 'function') dest.emit('pipe', this);
  this.on('data', onData);
  this.once('end', onEnd);
  this.on('error', onError);
  if (typeof this.resume === 'function') this.resume();
  return dest;
};

Stream.prototype.unpipe = function unpipe(dest?: any) {
  const entries = this._pipeEntries;
  if (!Array.isArray(entries) || entries.length === 0) return this;
  const keep = [];
  for (const entry of entries) {
    if (!dest || entry.dest === dest) {
      this.removeListener('data', entry.onData);
      this.removeListener('end', entry.onEnd);
      this.removeListener('error', entry.onError);
      if (typeof entry.dest?.emit === 'function') entry.dest.emit('unpipe', this);
    } else {
      keep.push(entry);
    }
  }
  this._pipeEntries = keep;
  if (keep.length === 0 && typeof this.pause === 'function') this.pause();
  return this;
};

export interface Readable extends EventEmitter {
  readable: boolean;
  readableEnded: boolean;
  destroyed: boolean;
  pipe<T>(dest: T, options?: { end?: boolean }): T;
  unpipe(dest?: any): this;
  _read(size: number): void;
  push(chunk: any, encoding?: BufferEncoding): boolean;
  read(size?: number): any;
  resume(): this;
  pause(): this;
  setEncoding(enc: string): this;
  destroy(err?: Error): this;
  [Symbol.asyncIterator](): AsyncIterableIterator<any>;
}

function _Readable(this: any, opts?: any) {
  if (!(this instanceof _Readable)) return new (_Readable as any)(opts);
  const self: any = this;
  Stream.call(self);
  self.readable = true;
  self.readableEnded = false;
  self.destroyed = false;
  self._buffer = [];
  self._flowing = false;
  self._ended = false;
  self._readableState = { highWaterMark: opts?.highWaterMark ?? 16384, objectMode: Boolean(opts?.objectMode), ended: false, reading: false, length: 0, buffer: self._buffer };
  if (opts?.read) self._readFn = opts.read.bind(self);
}
Object.setPrototypeOf(_Readable.prototype, Stream.prototype);
Object.setPrototypeOf(_Readable, Stream);

_Readable.prototype._read = function _read(this: any, size: number): void {
  if (this._readFn) this._readFn(size);
};

_Readable.prototype.push = function push(this: any, chunk: any, encoding?: BufferEncoding): boolean {
  if (chunk === null) {
    this._ended = true;
    if (this._flowing && this._buffer.length === 0) this._emitEnd();
    return false;
  }
  const data = typeof chunk === 'string' ? Buffer.from(chunk, encoding || 'utf8') : chunk;
  if (this._flowing) {
    this.emit('data', data);
    if (this._flowing && !this._ended && !this.destroyed && typeof this._read === 'function' && !this._pumpScheduled) {
      this._pumpScheduled = true;
      queueMicrotask(() => {
        this._pumpScheduled = false;
        if (this._flowing && !this._ended && !this.destroyed) {
          this._read(this._readableState?.highWaterMark || 16384);
        }
      });
    }
  } else { this._buffer.push(data); this.emit('readable'); }
  return true;
};

_Readable.prototype._emitEnd = function _emitEnd(this: any): void {
  if (this.readableEnded) return;
  this.readableEnded = true;
  this.readable = false;
  queueMicrotask(() => { this.emit('end'); this.emit('close'); });
};

_Readable.prototype.read = function read(this: any): any {
  if (this._buffer.length > 0) {
    const item = this._buffer.shift();
    if (this._buffer.length === 0 && this._ended) this._emitEnd();
    return item;
  }
  if (this._ended) this._emitEnd();
  return null;
};

_Readable.prototype.resume = function resume(this: any): any {
  this._flowing = true;
  queueMicrotask(() => {
    this._read(16384);
    while (this._flowing && this._buffer.length > 0) this.emit('data', this._buffer.shift());
    if (this._ended && this._buffer.length === 0) this._emitEnd();
  });
  return this;
};

_Readable.prototype.pause = function pause(this: any): any {
  this._flowing = false;
  return this;
};

const origOn = EventEmitter.prototype.on;
_Readable.prototype.on = function on(this: any, event: string | symbol, listener: (...args: any[]) => void): any {
  origOn.call(this, event, listener);
  if (event === 'data') this.resume();
  return this;
};
_Readable.prototype.addListener = _Readable.prototype.on;

_Readable.prototype.setEncoding = function setEncoding(this: any, _enc: string): any { return this; };

_Readable.prototype.destroy = function destroy(this: any, err?: Error): any {
  if (this.destroyed) return this;
  this.destroyed = true;
  this.readable = false;
  if (err) this.emit('error', err);
  this.emit('close');
  return this;
};

_Readable.prototype[Symbol.asyncIterator] = async function* (this: any): AsyncIterableIterator<any> {
  const queue: any[] = [];
  let done = this.readableEnded;
  let error: Error | null = null;
  let notify: (() => void) | null = null;
  const wake = () => { if (notify) { const n = notify; notify = null; n(); } };
  this.on('data', (c: any) => { queue.push(c); wake(); });
  this.once('end', () => { done = true; wake(); });
  this.once('error', (e: Error) => { error = e; done = true; wake(); });
  while (true) {
    if (queue.length > 0) { yield queue.shift(); continue; }
    if (error) throw error;
    if (done) return;
    await new Promise<void>((r) => { notify = r; });
  }
};

(_Readable as any).from = function from(iterable: any): Readable {
  const r = new (Readable as any)();
  queueMicrotask(async () => {
    try {
      if (typeof iterable === 'string' || iterable instanceof Uint8Array) r.push(iterable);
      else if (iterable && typeof iterable[Symbol.asyncIterator] === 'function') { for await (const c of iterable) r.push(c); }
      else if (iterable && typeof iterable[Symbol.iterator] === 'function') { for (const c of iterable) r.push(c); }
      r.push(null);
    } catch (err) { r.destroy(err as Error); }
  });
  return r;
};

(_Readable as any).fromWeb = function fromWeb(webStream: ReadableStream<Uint8Array>): Readable {
  const r = new (Readable as any)();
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
};

(_Readable as any).toWeb = function toWeb(nodeStream: Readable): ReadableStream<Uint8Array> {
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
};

export interface Writable extends EventEmitter {
  writable: boolean;
  writableEnded: boolean;
  writableFinished: boolean;
  destroyed: boolean;
  _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void;
  write(chunk: any, encodingOrCb?: any, maybeCb?: any): boolean;
  end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this;
  cork(): void;
  uncork(): void;
  destroy(err?: Error): this;
}

function _Writable(this: any, opts?: any) {
  if (!(this instanceof _Writable)) return new (_Writable as any)(opts);
  const self: any = this;
  Stream.call(self);
  self.writable = true;
  self.writableEnded = false;
  self.writableFinished = false;
  self.destroyed = false;
  self._writableState = { highWaterMark: opts?.highWaterMark ?? 16384, objectMode: Boolean(opts?.objectMode), ended: false, finished: false };
  if (opts?.write) self._writeFn = opts.write.bind(self);
  if (opts?.final) self._finalFn = opts.final.bind(self);
}
Object.setPrototypeOf(_Writable.prototype, Stream.prototype);
Object.setPrototypeOf(_Writable, Stream);

_Writable.prototype._write = function _write(this: any, chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
  if (this._writeFn) this._writeFn(chunk, encoding, cb);
  else cb();
};

_Writable.prototype.write = function write(this: any, chunk: any, encodingOrCb?: any, maybeCb?: any): boolean {
  const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8';
  const cb = typeof encodingOrCb === 'function' ? encodingOrCb : maybeCb;
  this._write(chunk, encoding, (err?: Error | null) => { if (err) this.emit('error', err); cb?.(err); });
  return true;
};

_Writable.prototype.end = function end(this: any, chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): any {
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
};

_Writable.prototype.cork = function cork(): void {};
_Writable.prototype.uncork = function uncork(): void {};
_Writable.prototype.destroy = function destroy(this: any, err?: Error): any {
  if (this.destroyed) return this;
  this.destroyed = true;
  this.writable = false;
  if (err) this.emit('error', err);
  this.emit('close');
  return this;
};

export interface Duplex extends Readable {
  writable: boolean;
  writableEnded: boolean;
  writableFinished: boolean;
  _write(chunk: any, encoding: string, cb: (err?: Error | null) => void): void;
  write(chunk: any, encodingOrCb?: any, maybeCb?: any): boolean;
  end(chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): this;
}

function _Duplex(this: any, opts?: any) {
  if (!(this instanceof _Duplex)) return new (_Duplex as any)(opts);
  const self: any = this;
  _Readable.call(self, opts);
  self.writable = true;
  self.writableEnded = false;
  self.writableFinished = false;
  self._writableState = { highWaterMark: opts?.highWaterMark ?? 16384, objectMode: Boolean(opts?.objectMode), ended: false, finished: false };
  if (opts?.write) self._writeFn = opts.write.bind(self);
  if (opts?.final) self._finalFn = opts.final.bind(self);
}
Object.setPrototypeOf(_Duplex.prototype, _Readable.prototype);
Object.setPrototypeOf(_Duplex, _Readable);
_Duplex.prototype._write = _Writable.prototype._write;
_Duplex.prototype.write = _Writable.prototype.write;
_Duplex.prototype.end = function end(this: any, chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): any {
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
};

export interface Transform extends Duplex {}

function _Transform(this: any, opts?: any) {
  if (!(this instanceof _Transform)) return new (_Transform as any)(opts);
  const self: any = this;
  _Duplex.call(self, opts);
  if (opts?.transform) self._transformFn = opts.transform.bind(self);
  if (opts?.flush) self._flushFn = opts.flush.bind(self);
}
Object.setPrototypeOf(_Transform.prototype, _Duplex.prototype);
Object.setPrototypeOf(_Transform, _Duplex);

_Transform.prototype._write = function _write(this: any, chunk: any, encoding: string, cb: (err?: Error | null) => void): void {
  const done = (err?: Error | null, data?: any) => {
    if (data !== undefined && data !== null) this.push(data);
    cb(err);
  };
  if (this._transformFn) this._transformFn(chunk, encoding, done);
  else if (typeof this._transform === 'function') this._transform(chunk, encoding, done);
  else { this.push(chunk); cb(); }
};

_Transform.prototype.end = function end(this: any, chunkOrCb?: any, encodingOrCb?: any, maybeCb?: any): any {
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
  else if (typeof this._flush === 'function') this._flush(finish);
  else finish();
  return this;
};

function _PassThrough(this: any, opts?: any) {
  if (!(this instanceof _PassThrough)) return new (_PassThrough as any)(opts);
  _Transform.call(this, opts);
}
Object.setPrototypeOf(_PassThrough.prototype, _Transform.prototype);
Object.setPrototypeOf(_PassThrough, _Transform);


export const Readable = _Readable as unknown as {
  new (opts?: { read?: (this: Readable, size: number) => void; objectMode?: boolean }): Readable;
  (this: any, opts?: any): any;
  from(iterable: any): Readable;
  fromWeb(webStream: ReadableStream<Uint8Array>): Readable;
  toWeb(nodeStream: Readable): ReadableStream<Uint8Array>;
  prototype: Readable;
};
export const Writable = _Writable as unknown as {
  new (opts?: {
    write?: (this: Writable, chunk: any, encoding: string, cb: (err?: Error | null) => void) => void;
    final?: (this: Writable, cb: (err?: Error | null) => void) => void;
  }): Writable;
  (this: any, opts?: any): any;
  prototype: Writable;
};
export const Duplex = _Duplex as unknown as {
  new (opts?: any): Duplex;
  (this: any, opts?: any): any;
  prototype: Duplex;
};
export const Transform = _Transform as unknown as {
  new (opts?: {
    transform?: (this: Transform, chunk: any, encoding: string, cb: (err?: Error | null, data?: any) => void) => void;
    flush?: (this: Transform, cb: (err?: Error | null, data?: any) => void) => void;
  }): Transform;
  (this: any, opts?: any): any;
  prototype: Transform;
};
export const PassThrough = _PassThrough as unknown as {
  new (opts?: any): Transform;
  (this: any, opts?: any): any;
  prototype: Transform;
};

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
