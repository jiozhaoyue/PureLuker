import { describe, it, expect } from 'vitest';
import { prepareEngineSlotSwitch, ENGINE_SLOTS_ROOT, normalizeEngineId } from '../src/runtime/targets/engine-slots.js';

function createMemVfs(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const dirs = new Set<string>(['/app', '/app/data', '/app/data/default-user']);
  return {
    existsSync: (p: string) => files.has(p) || dirs.has(p),
    mkdirSync: (p: string) => { dirs.add(p); },
    readFileSync: (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    writeFileSync: (p: string, data: string) => { files.set(p, String(data)); },
    _files: files,
  } as any;
}

describe('engine-slots (VFS dual-engine config isolation)', () => {
  it('normalizes aliases cleanly', () => {
    expect(normalizeEngineId('st')).toBe('sillytavern');
    expect(normalizeEngineId('PureTavern')).toBe('sillytavern');
    expect(normalizeEngineId('luker')).toBe('luker');
    expect(normalizeEngineId('unknown', 'luker')).toBe('luker');
  });

  it('snapshots current config.yaml and restores target engine config on switch', () => {
    const vfs = createMemVfs({
      '/app/config.yaml': 'port: 8000\nengine: luker\n',
      '/app/data/default-user/settings.json': '{"theme":"dark"}',
      [`${ENGINE_SLOTS_ROOT}/sillytavern/config.yaml`]: 'port: 8000\nengine: st\n',
    });

    const res = prepareEngineSlotSwitch(vfs, 'luker', 'sillytavern');
    expect(res.from).toBe('luker');
    expect(res.to).toBe('sillytavern');
    expect(res.savedConfig).toBe(true);
    expect(res.restoredConfig).toBe(true);
    expect(res.backedUpSettings).toBe(true);

    expect(vfs._files.get(`${ENGINE_SLOTS_ROOT}/luker/config.yaml`)).toContain('engine: luker');
    expect(vfs._files.get(`${ENGINE_SLOTS_ROOT}/luker/settings.luker.bak.json`)).toBe('{"theme":"dark"}');
    expect(vfs._files.get('/app/config.yaml')).toContain('engine: st');
  });
});
