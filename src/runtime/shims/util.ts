export const TextEncoder = globalThis.TextEncoder;
export const TextDecoder = globalThis.TextDecoder;
export function inherits(ctor: any, superCtor: any): void {
  if (!ctor || !superCtor) return;
  ctor.super_ = superCtor;
  if (superCtor.prototype) Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
}
export function promisify(fn: any): (...args: any[]) => Promise<any> {
  if (fn && fn[(promisify as any).custom]) return fn[(promisify as any).custom];
  return function (this: any, ...args: any[]) {
    return new Promise((resolve, reject) => {
      fn.call(this, ...args, (err: any, ...values: any[]) => {
        if (err) reject(err);
        else resolve(values.length <= 1 ? values[0] : values);
      });
    });
  };
}
(promisify as any).custom = Symbol.for('nodejs.util.(promisify as any).custom');
export function inspect(obj: unknown): string {
  try { return typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2); } catch { return String(obj); }
}
(inspect as any).defaultOptions = { maxArrayLength: 100, maxStringLength: 10000, depth: 2 };
(inspect as any).custom = Symbol.for('nodejs.util.inspect.custom');
export function format(f: any, ...args: any[]): string {
  if (typeof f !== 'string') return [f, ...args].map((a) => inspect(a)).join(' ');
  let i = 0;
  let str = f.replace(/%[sdjifoO%]/g, (x) => {
    if (x === '%%') return '%';
    if (i >= args.length) return x;
    const val = args[i++];
    if (x === '%s') return String(val);
    if (x === '%d' || x === '%i' || x === '%f') return String(Number(val));
    return inspect(val);
  });
  while (i < args.length) { str += ' ' + (typeof args[i] === 'string' ? args[i] : inspect(args[i])); i++; }
  return str;
}
export function deprecate<T extends Function>(fn: T): T { return fn; }
export function debuglog(): (...args: any[]) => void { return () => {}; }
export function stripVTControlCharacters(str: string): string { return String(str || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, ''); }
export const types = {
  isUint8Array: (v: unknown): v is Uint8Array => v instanceof Uint8Array,
  isArrayBuffer: (v: unknown): v is ArrayBuffer => v instanceof ArrayBuffer,
  isArrayBufferView: (v: unknown): v is ArrayBufferView => ArrayBuffer.isView(v),
  isDate: (v: unknown): v is Date => v instanceof Date,
  isRegExp: (v: unknown): v is RegExp => v instanceof RegExp,
  isPromise: (v: unknown): v is Promise<unknown> => v instanceof Promise,
  isNativeError: (v: unknown): v is Error => v instanceof Error,
  isMap: (v: unknown): v is Map<unknown, unknown> => v instanceof Map,
  isSet: (v: unknown): v is Set<unknown> => v instanceof Set,
  isTypedArray: (v: unknown): boolean => ArrayBuffer.isView(v) && !(v instanceof DataView),
};
export const isArray = Array.isArray;
export const isBuffer = (v: unknown): boolean => v instanceof Uint8Array;
export const isDate = types.isDate;
export const isError = types.isNativeError;
export const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null;
export const isString = (v: unknown): v is string => typeof v === 'string';
export default { TextEncoder, TextDecoder, inherits, promisify, inspect, format, deprecate, debuglog, stripVTControlCharacters, types, isArray, isBuffer, isDate, isError, isObject, isString };

export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!isDeepStrictEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a as Record<string, unknown>);
  const kb = Object.keys(b as Record<string, unknown>);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!isDeepStrictEqual((a as any)[k], (b as any)[k])) return false;
  }
  return true;
}
