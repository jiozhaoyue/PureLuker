import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadTarget, ROOT } from './targets.mjs';
import { stageUpstreamAssets } from './build/upstream-assets.mjs';
import { buildRuntimeBundles } from './build/runtime-bundles.mjs';
import { emitPwaAndShellAssets } from './build/pwa-sw.mjs';
import { buildHostSettingsPage } from './build/host-settings-ui.mjs';

const target = loadTarget();
const upstreamDir = target.upstreamDirAbs;
const upstreamPublic = path.join(upstreamDir, 'public');
const upstreamNodeModules = path.join(upstreamDir, 'node_modules');
const distWeb = target.outDirAbs;
const iconsDir = path.join(ROOT, 'assets', 'icons');
const docsSiteDir = path.join(ROOT, 'docs-site');
const brandName = target.brandName || 'PureLuker';
const upstreamBrand = target.upstreamBrand || 'Luker';
const dbName = target.dbName || 'pureluker';
const shimFilename = target.shimFilename || 'pureluker-shim.js';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const useCache = !process.argv.includes('--no-cache') && process.env.PURELUKER_NO_CACHE !== '1';

const { frontendManifest } = await stageUpstreamAssets({
  rootDir: ROOT,
  target,
  upstreamDir,
  upstreamPublic,
  upstreamNodeModules,
  distWeb,
  brandName,
  upstreamBrand,
  useCache,
});

await buildRuntimeBundles({
  rootDir: ROOT,
  target,
  upstreamDir,
  upstreamNodeModules,
  distWeb,
  brandName,
  upstreamBrand,
  dbName,
  shimFilename,
  pkgVersion: pkg.version,
});

await emitPwaAndShellAssets({
  rootDir: ROOT,
  target,
  distWeb,
  frontendManifest,
  iconsDir,
  docsSiteDir,
  brandName,
  dbName,
  shimFilename,
});

await buildHostSettingsPage({
  rootDir: ROOT,
  outDir: distWeb,
  brandName,
  version: pkg.version,
  iconSrc: './img/apple-icon-57x57.png',
});

let gitCommit = (process.env.GITHUB_SHA || '').trim();
if (!gitCommit) {
  try {
    gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    gitCommit = 'unknown';
  }
}
fs.writeFileSync(
  path.join(distWeb, 'build-meta.json'),
  JSON.stringify(
    {
      commit: gitCommit,
      version: pkg.version,
      target: target.id,
      builtAt: new Date().toISOString(),
    },
    null,
    2,
  ) + '\n',
);

console.log('[build] PureLuker static Web/PWA + Docs build succeeded:', distWeb);
