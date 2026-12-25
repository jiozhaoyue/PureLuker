import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHIM_SRC_DIR = path.join(ROOT, 'src', 'shim');
const DIST_WEB = path.join(ROOT, 'dist', 'web');
const DIST_DIR = path.join(ROOT, 'dist');

const LIMITS = {
  maxShimBytes: 250 * 1024,
  maxBackendBytes: 6 * 1024 * 1024,
  maxSoundFileBytes: 200 * 1024,
  maxSinglefileLiteBytes: 18 * 1024 * 1024,
  maxSinglefileFullBytes: 70 * 1024 * 1024,
};

const FORBIDDEN_SINGLEFILE_EXCLUDES = [
  'tiktoken.browser.js',
  'just-bash.browser.js',
  'kokoro.web.js',
  'pdf.worker.min.mjs',
  'pdf.min.mjs',
];

const FORBIDDEN_HANDWRITTEN_BACKEND_FILES = [
  'router.ts',
  'store.ts',
  'png-card.ts',
  'json-patch.ts',
  'backup-archive.ts',
  'generation-client.ts',
];

const WHEEL_PATTERNS = [
  { name: 'hand-rolled CRC32 table', re: /0xedb88320/i },
  { name: 'hand-rolled PNG tEXt chunk header', re: /0x74\s*;\s*\/\/\s*t/i },
  { name: 'hand-rolled JSON Pointer unescape', re: /function\s+parsePointer\s*\(/ },
];

const failures = [];

function checkSizeBudgets() {
  const shimPath = path.join(DIST_WEB, 'pureluker-shim.js');
  if (fs.existsSync(shimPath)) {
    const size = fs.statSync(shimPath).size;
    console.log(`[gate] pureluker-shim.js (shell glue): ${(size / 1024).toFixed(1)} KB / ${(LIMITS.maxShimBytes / 1024).toFixed(0)} KB`);
    if (size > LIMITS.maxShimBytes) {
      failures.push(`pureluker-shim.js exceeds budget (${size} > ${LIMITS.maxShimBytes})`);
    }
  } else {
    console.log('[gate] pureluker-shim.js not built yet; skipping size check.');
  }

  const backendPath = path.join(DIST_WEB, 'pureluker-backend.js');
  if (fs.existsSync(backendPath)) {
    const size = fs.statSync(backendPath).size;
    console.log(`[gate] pureluker-backend.js (upstream runtime): ${(size / 1024 / 1024).toFixed(2)} MB / ${(LIMITS.maxBackendBytes / 1024 / 1024).toFixed(0)} MB`);
    if (size > LIMITS.maxBackendBytes) {
      failures.push(`pureluker-backend.js exceeds budget (${size} > ${LIMITS.maxBackendBytes})`);
    }
  }

  const soundsDir = path.join(DIST_WEB, 'sounds');
  if (fs.existsSync(soundsDir)) {
    for (const file of fs.readdirSync(soundsDir)) {
      const full = path.join(soundsDir, file);
      if (!fs.statSync(full).isFile()) continue;
      const size = fs.statSync(full).size;
      if (size > LIMITS.maxSoundFileBytes) {
        failures.push(`Sound asset dist/web/sounds/${file} exceeds budget (${size} > ${LIMITS.maxSoundFileBytes})`);
      }
    }
  }

  if (fs.existsSync(DIST_DIR)) {
    for (const file of fs.readdirSync(DIST_DIR)) {
      if (!/-singlefile(?:-(?:lite|full))?\.html$/.test(file)) continue;
      const isFull = file.endsWith('-singlefile-full.html');
      const limit = isFull ? LIMITS.maxSinglefileFullBytes : LIMITS.maxSinglefileLiteBytes;
      const label = isFull ? 'Full' : 'Lite';
      const size = fs.statSync(path.join(DIST_DIR, file)).size;
      console.log(`[gate] ${file} (${label}): ${(size / 1024 / 1024).toFixed(2)} MB / ${(limit / 1024 / 1024).toFixed(0)} MB`);
      if (size > limit) {
        failures.push(`Single-file HTML dist/${file} exceeds ${label} budget (${size} > ${limit})`);
      }
    }
  }
}

function checkNoHandwrittenBackendOrWheels() {
  for (const banned of FORBIDDEN_HANDWRITTEN_BACKEND_FILES) {
    if (fs.existsSync(path.join(SHIM_SRC_DIR, banned))) {
      failures.push(`Forbidden hand-written backend module found in src/shim/${banned} (must execute real upstream backend)`);
    }
  }
  for (const file of fs.readdirSync(SHIM_SRC_DIR)) {
    if (!file.endsWith('.ts')) continue;
    const text = fs.readFileSync(path.join(SHIM_SRC_DIR, file), 'utf8');
    for (const pat of WHEEL_PATTERNS) {
      if (pat.re.test(text)) {
        failures.push(`Forbidden hand-rolled wheel pattern (${pat.name}) detected in src/shim/${file}`);
      }
    }
  }
}

function checkSinglefileExcludes() {
  const sfScript = fs.readFileSync(path.join(ROOT, 'scripts', 'build-singlefile.mjs'), 'utf8');
  for (const token of FORBIDDEN_SINGLEFILE_EXCLUDES) {
    const escaped = token.replace(/\./g, '\\.');
    if (!sfScript.includes(escaped) && !sfScript.includes(token)) {
      failures.push(`scripts/build-singlefile.mjs must exclude optional heavy chunk in Lite mode: ${token}`);
    }
  }
}

checkSizeBudgets();
checkNoHandwrittenBackendOrWheels();
checkSinglefileExcludes();

if (failures.length > 0) {
  console.error('[gate] FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('[gate] PASSED: thin shell budget, upstream backend runtime budget, zero hand-written backend routes, and single-file excludes verified.');
