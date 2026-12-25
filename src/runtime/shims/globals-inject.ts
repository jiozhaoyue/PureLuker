import { Buffer as BufferImpl } from 'buffer';
import processShim from './process.js';

export const Buffer = BufferImpl;
export const process = processShim;
export const global = globalThis;

function wrapTimer(id: ReturnType<typeof globalThis.setTimeout>) {
  return {
    __id: id,
    ref() { return this; },
    unref() { return this; },
    hasRef() { return false; },
    refresh() { return this; },
    [Symbol.toPrimitive]() { return Number(id); },
  };
}

export function setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: any[]) {
  return wrapTimer(globalThis.setTimeout(fn, ms, ...args));
}
export function setInterval(fn: (...args: any[]) => void, ms?: number, ...args: any[]) {
  return wrapTimer(globalThis.setInterval(fn, ms, ...args));
}
export function clearTimeout(t: any) {
  globalThis.clearTimeout(t && typeof t === 'object' && '__id' in t ? t.__id : t);
}
export function clearInterval(t: any) {
  globalThis.clearInterval(t && typeof t === 'object' && '__id' in t ? t.__id : t);
}
