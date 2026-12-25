import * as path from '../path.js';
import { vfs } from '../../vfs/index.js';

interface PersistOptions {
  dir?: string;
}

class BrowserPersistInstance {
  private dir = '/app/data/_storage';

  async init(opts: PersistOptions = {}): Promise<void> {
    if (opts.dir) this.dir = path.resolve(opts.dir);
    if (!vfs.existsSync(this.dir)) vfs.mkdirSync(this.dir, { recursive: true });
  }

  private fileForKey(key: string): string {
    const safe = encodeURIComponent(String(key));
    return path.join(this.dir, `${safe}.json`);
  }

  async setItem(key: string, value: unknown): Promise<void> {
    if (!vfs.existsSync(this.dir)) vfs.mkdirSync(this.dir, { recursive: true });
    vfs.writeFileSync(this.fileForKey(key), JSON.stringify({ key, value }));
  }

  async getItem(key: string): Promise<any> {
    const fp = this.fileForKey(key);
    if (!vfs.existsSync(fp)) return undefined;
    try {
      const parsed = JSON.parse(vfs.readFileSync(fp, 'utf8'));
      return parsed.value;
    } catch {
      return undefined;
    }
  }

  async removeItem(key: string): Promise<void> {
    const fp = this.fileForKey(key);
    if (vfs.existsSync(fp)) vfs.unlinkSync(fp);
  }

  async clear(): Promise<void> {
    if (!vfs.existsSync(this.dir)) return;
    for (const f of vfs.readdirSync(this.dir) as string[]) {
      vfs.unlinkSync(path.join(this.dir, f));
    }
  }

  async keys(filter?: (datum: { key: string; value: any }) => boolean): Promise<string[]> {
    const items = await this.data();
    return items.filter((d) => (!filter ? true : filter(d))).map((d) => d.key);
  }

  async values(filter?: (datum: { key: string; value: any }) => boolean): Promise<any[]> {
    const items = await this.data();
    return items.filter((d) => (!filter ? true : filter(d))).map((d) => d.value);
  }

  async data(): Promise<Array<{ key: string; value: any }>> {
    if (!vfs.existsSync(this.dir)) return [];
    const out: Array<{ key: string; value: any }> = [];
    for (const f of vfs.readdirSync(this.dir) as string[]) {
      if (!f.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(vfs.readFileSync(path.join(this.dir, f), 'utf8'));
        out.push({ key: parsed.key, value: parsed.value });
      } catch {}
    }
    return out;
  }

  async forEach(cb: (datum: { key: string; value: any }) => Promise<void> | void): Promise<void> {
    for (const item of await this.data()) {
      await cb(item);
    }
  }

  async length(): Promise<number> {
    return (await this.keys()).length;
  }
}

const defaultInstance = new BrowserPersistInstance();
export function create(opts?: PersistOptions) {
  const inst = new BrowserPersistInstance();
  if (opts) void inst.init(opts);
  return inst;
}

export default Object.assign(defaultInstance, { create });
