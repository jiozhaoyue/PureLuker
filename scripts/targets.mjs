import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveTargetId(argv = process.argv, env = process.env) {
  const eq = argv.find((a) => a.startsWith('--target='));
  if (eq) return eq.slice('--target='.length).trim() || 'luker';
  const idx = argv.indexOf('--target');
  if (idx !== -1 && argv[idx + 1]) return String(argv[idx + 1]).trim() || 'luker';
  if (env.PURELUKER_TARGET && env.PURELUKER_TARGET.trim()) return env.PURELUKER_TARGET.trim();
  return 'luker';
}

export function loadTarget(targetId = resolveTargetId()) {
  const cfgPath = path.join(ROOT, 'targets', `${targetId}.json`);
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Unknown target "${targetId}". Expected config at ${cfgPath}`);
  }
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const lockPath = path.join(ROOT, cfg.lockFile);
  const lock = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, 'utf8')) : null;
  return {
    ...cfg,
    configPath: cfgPath,
    lockPath,
    lock,
    upstreamDirAbs: path.resolve(
      ROOT,
      process.env.PURELUKER_UPSTREAM_DIR || cfg.upstreamDir,
    ),
    outDirAbs: path.resolve(ROOT, cfg.outDir),
    manifestAbs: path.resolve(ROOT, cfg.manifestFile),
  };
}
