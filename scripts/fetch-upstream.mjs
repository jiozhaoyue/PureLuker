import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadTarget } from './targets.mjs';

const target = loadTarget();
const targetDir = target.upstreamDirAbs;
const overrideRef = (process.env.PURELUKER_UPSTREAM_REF || '').trim();
const desiredRef = overrideRef || target.lock?.commit || target.branch || 'release';

if (fs.existsSync(path.join(targetDir, 'public', 'index.html')) && !overrideRef) {
  console.log(`[fetch-upstream:${target.id}] Using existing upstream at ${targetDir}`);
  process.exit(0);
}

const repoUrl = `https://github.com/${target.repository}.git`;
if (overrideRef && fs.existsSync(path.join(targetDir, '.git'))) {
  console.log(`[fetch-upstream:${target.id}] Updating upstream to ref "${overrideRef}"...`);
  execFileSync('git', ['-C', targetDir, 'fetch', '--depth', '1', 'origin', overrideRef], { stdio: 'inherit' });
  execFileSync('git', ['-C', targetDir, 'checkout', 'FETCH_HEAD'], { stdio: 'inherit' });
  console.log(`[fetch-upstream:${target.id}] Updated at ${targetDir}`);
  process.exit(0);
}

fs.mkdirSync(targetDir, { recursive: true });
const refLabel = overrideRef || (target.lock?.commit ? `${target.branch} @ ${target.lock.commit.slice(0, 8)}` : target.branch);
console.log(`[fetch-upstream:${target.id}] Cloning ${repoUrl} (${refLabel})...`);

execFileSync('git', ['init', targetDir], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'remote', 'add', 'origin', repoUrl], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'fetch', '--depth', '1', 'origin', desiredRef], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'checkout', 'FETCH_HEAD'], { stdio: 'inherit' });

console.log(`[fetch-upstream:${target.id}] Ready at ${targetDir}`);
