import type { vfs as VfsType } from '../vfs/index.js';

export type EngineId = 'luker' | 'sillytavern';

export const ENGINE_SLOTS_ROOT = '/app/.pureluker/engine-slots';
export const VALID_ENGINES: readonly EngineId[] = ['luker', 'sillytavern'];

export function isEngineId(value: unknown): value is EngineId {
  return value === 'luker' || value === 'sillytavern';
}

export function normalizeEngineId(value: unknown, fallback: EngineId = 'luker'): EngineId {
  const s = String(value ?? '').trim().toLowerCase();
  if (s === 'luker' || s === 'sillytavern') return s;
  if (s === 'st' || s === 'puretavern') return 'sillytavern';
  return fallback;
}

function ensureDir(vfs: typeof VfsType, dirPath: string): void {
  if (!vfs.existsSync(dirPath)) {
    vfs.mkdirSync(dirPath, { recursive: true });
  }
}

export interface EngineSwitchPrepResult {
  from: EngineId;
  to: EngineId;
  savedConfig: boolean;
  restoredConfig: boolean;
  backedUpSettings: boolean;
}

/**
 * Snapshots engine-specific config (/app/config.yaml) and backs up settings.json
 * before switching between Luker and SillyTavern on the same shared /app/data VFS.
 */
export function prepareEngineSlotSwitch(
  vfs: typeof VfsType,
  fromRaw: unknown,
  toRaw: unknown,
  opts?: { configPath?: string; defaultSettingsPath?: string },
): EngineSwitchPrepResult {
  const from = normalizeEngineId(fromRaw, 'luker');
  const to = normalizeEngineId(toRaw, from === 'luker' ? 'sillytavern' : 'luker');
  const configPath = opts?.configPath || '/app/config.yaml';
  const defaultSettingsPath = opts?.defaultSettingsPath || '/app/data/default-user/settings.json';

  const fromDir = `${ENGINE_SLOTS_ROOT}/${from}`;
  const toDir = `${ENGINE_SLOTS_ROOT}/${to}`;
  ensureDir(vfs, fromDir);
  ensureDir(vfs, toDir);

  let savedConfig = false;
  if (vfs.existsSync(configPath)) {
    const raw = vfs.readFileSync(configPath, 'utf8');
    vfs.writeFileSync(`${fromDir}/config.yaml`, raw);
    savedConfig = true;
  }

  let backedUpSettings = false;
  if (vfs.existsSync(defaultSettingsPath)) {
    const rawSettings = vfs.readFileSync(defaultSettingsPath, 'utf8');
    vfs.writeFileSync(`${fromDir}/settings.${from}.bak.json`, rawSettings);
    backedUpSettings = true;
  }

  let restoredConfig = false;
  const targetConfigSlot = `${toDir}/config.yaml`;
  if (from !== to && vfs.existsSync(targetConfigSlot)) {
    const targetCfg = vfs.readFileSync(targetConfigSlot, 'utf8');
    vfs.writeFileSync(configPath, targetCfg);
    restoredConfig = true;
  }

  return {
    from,
    to,
    savedConfig,
    restoredConfig,
    backedUpSettings,
  };
}
