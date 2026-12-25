export class AsyncLocalStorage<T = unknown> {
  private currentStore: T | undefined = undefined;
  getStore(): T | undefined { return this.currentStore; }
  run<R>(store: T, callback: (...args: any[]) => R, ...args: any[]): R {
    const prev = this.currentStore;
    this.currentStore = store;
    try {
      const result = callback(...args);
      if (result && typeof (result as any).finally === 'function') {
        return (result as any).finally(() => { this.currentStore = prev; });
      }
      this.currentStore = prev;
      return result;
    } catch (err) {
      this.currentStore = prev;
      throw err;
    }
  }
  enterWith(store: T): void { this.currentStore = store; }
  exit<R>(callback: (...args: any[]) => R, ...args: any[]): R { return this.run(undefined as unknown as T, callback, ...args); }
  disable(): void { this.currentStore = undefined; }
}
export class AsyncResource {
  type: string;
  constructor(type: string) { this.type = type; }
  runInAsyncScope<R>(fn: (...args: any[]) => R, thisArg?: unknown, ...args: any[]): R { return fn.apply(thisArg, args); }
  emitDestroy(): this { return this; }
}
export default { AsyncLocalStorage, AsyncResource };
