import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'upstream.lock.json'), 'utf8'));
const targetDir = process.env.PURELUKER_UPSTREAM_DIR || path.join(ROOT, '.upstream');
const overrideRef = (process.env.PURELUKER_UPSTREAM_REF || '').trim();
const desiredRef = overrideRef || lock.commit;

if (fs.existsSync(path.join(targetDir, 'public', 'index.html')) && !overrideRef) {
  console.log(`[fetch-upstream] Using existing upstream at ${targetDir}`);
  process.exit(0);
}

const repoUrl = `https://github.com/${lock.repository}.git`;
if (overrideRef && fs.existsSync(path.join(targetDir, '.git'))) {
  console.log(`[fetch-upstream] Updating upstream to ref "${overrideRef}"...`);
  execFileSync('git', ['-C', targetDir, 'fetch', '--depth', '1', 'origin', overrideRef], { stdio: 'inherit' });
  execFileSync('git', ['-C', targetDir, 'checkout', 'FETCH_HEAD'], { stdio: 'inherit' });
  console.log(`[fetch-upstream] Updated at ${targetDir}`);
  process.exit(0);
}

fs.mkdirSync(targetDir, { recursive: true });
console.log(`[fetch-upstream] Cloning ${repoUrl} (${overrideRef || `${lock.branch} @ ${lock.commit.slice(0, 8)}`})...`);

execFileSync('git', ['init', targetDir], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'remote', 'add', 'origin', repoUrl], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'fetch', '--depth', '1', 'origin', desiredRef], { stdio: 'inherit' });
execFileSync('git', ['-C', targetDir, 'checkout', 'FETCH_HEAD'], { stdio: 'inherit' });

console.log(`[fetch-upstream] Ready at ${targetDir}`);
