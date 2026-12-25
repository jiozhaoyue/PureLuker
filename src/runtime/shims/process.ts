import { EventEmitter } from 'events';

let currentCwd = '/app';
const startTime = Date.now();

class BrowserProcess extends EventEmitter {
  env: Record<string, string | undefined> = { NODE_ENV: 'production', PURELUKER_BROWSER: '1' };
  argv: string[] = ['node', '/app/server.js'];
  execArgv: string[] = [];
  execPath = '/usr/bin/node';
  version = 'v20.18.0';
  versions = { node: '20.18.0', v8: '12.0.0', modules: '115' };
  platform = 'linux';
  arch = 'x64';
  pid = 1;
  ppid = 0;
  title = 'pureluker';
  stdout = { write: (s: string) => { console.log(String(s).trimEnd()); return true; }, isTTY: false, columns: 80 };
  stderr = { write: (s: string) => { console.warn(String(s).trimEnd()); return true; }, isTTY: false, columns: 80 };
  stdin = { isTTY: false, resume() {}, pause() {}, on() { return this; } };
  cwd(): string { return currentCwd; }
  chdir(dir: string): void { currentCwd = dir.startsWith('/') ? dir : `${currentCwd}/${dir}`; }
  nextTick(cb: (...args: any[]) => void, ...args: any[]): void { queueMicrotask(() => cb(...args)); }
  uptime(): number { return (Date.now() - startTime) / 1000; }
  hrtime = Object.assign(
    (prev?: [number, number]): [number, number] => {
      const ms = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let sec = Math.floor(ms / 1000);
      let nano = Math.floor((ms % 1000) * 1e6);
      if (prev) { sec -= prev[0]; nano -= prev[1]; if (nano < 0) { sec -= 1; nano += 1e9; } }
      return [sec, nano];
    },
    { bigint: (): bigint => BigInt(Math.floor((typeof performance !== 'undefined' ? performance.now() : Date.now()) * 1e6)) },
  );
  memoryUsage() { return { rss: 64 * 1024 * 1024, heapTotal: 32 * 1024 * 1024, heapUsed: 16 * 1024 * 1024, external: 0, arrayBuffers: 0 }; }
  exit(code = 0): void { console.warn(`[PureLuker] process.exit(${code}) intercepted in browser runtime.`); }
  kill(): void {}
  umask(): number { return 0o022; }
}

const proc = new BrowserProcess();
if (typeof globalThis !== 'undefined' && !(globalThis as any).process) {  }

export const env = proc.env;
export const argv = proc.argv;
export const version = proc.version;
export const versions = proc.versions;
export const platform = proc.platform;
export const arch = proc.arch;
export const cwd = proc.cwd.bind(proc);
export const chdir = proc.chdir.bind(proc);
export const nextTick = proc.nextTick.bind(proc);
export const hrtime = proc.hrtime;
export const stdout = proc.stdout;
export const stderr = proc.stderr;
export const stdin = proc.stdin;
export const exit = proc.exit.bind(proc);
export const uptime = proc.uptime.bind(proc);
export const memoryUsage = proc.memoryUsage.bind(proc);
export const on = proc.on.bind(proc);
export const off = proc.off.bind(proc);
export const once = proc.once.bind(proc);
export const emit = proc.emit.bind(proc);
export default proc;
