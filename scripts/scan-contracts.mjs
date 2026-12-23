import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstreamDir = process.env.PURELUKER_UPSTREAM_DIR || path.join(ROOT, '.upstream');
const publicDir = path.join(upstreamDir, 'public');
const manifestPath = path.join(ROOT, 'shim', 'route-manifest.json');
const updateMode = process.argv.includes('--update');

const IMPLEMENTED_PREFIXES = [
  '/api/bootstrap',
  '/api/settings',
  '/api/characters',
  '/api/chats',
  '/api/worldinfo',
  '/api/presets',
  '/api/groups',
  '/api/secrets',
  '/api/themes',
  '/api/quick-replies',
  '/api/backgrounds',
  '/api/skills',
  '/api/state',
  '/api/storage',
  '/api/system',
  '/api/stats',
  '/api/tokenizers',
  '/api/backends/chat-completions/generate',
  '/api/provider-request/send',
  '/api/generation',
];

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(js|mjs|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function scanUpstreamRoutes(dir = publicDir) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Upstream public/ directory not found at ${dir}. Run npm run fetch-upstream first.`);
  }
  const routes = new Set(['/csrf-token', '/version']);
  const regex = /["'`](\/api\/[a-zA-Z0-9_\-/{}:]+)["'`]/g;
  for (const file of walkFiles(dir)) {
    const content = fs.readFileSync(file, 'utf8');
    let match;
    while ((match = regex.exec(content)) !== null) {
      routes.add(match[1].split('?')[0]);
    }
  }
  return Array.from(routes).sort();
}

function classifyRoute(route) {
  if (route === '/csrf-token' || route === '/version') return 'implemented';
  if (IMPLEMENTED_PREFIXES.some((p) => route === p || route.startsWith(`${p}/`))) {
    return 'implemented';
  }
  return 'degraded';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const scanned = scanUpstreamRoutes();

  if (updateMode || !fs.existsSync(manifestPath)) {
    const routesObj = {};
    for (const r of scanned) routesObj[r] = classifyRoute(r);
    const manifest = {
      generatedAt: new Date().toISOString(),
      totalRoutes: scanned.length,
      implementedCount: Object.values(routesObj).filter((v) => v === 'implemented').length,
      degradedCount: Object.values(routesObj).filter((v) => v === 'degraded').length,
      routes: routesObj,
    };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `[scan-contracts] Updated route-manifest.json: ${manifest.totalRoutes} routes (${manifest.implementedCount} implemented, ${manifest.degradedCount} degraded).`,
    );
    process.exit(0);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const known = new Set(Object.keys(manifest.routes || {}));
  const missing = scanned.filter((r) => !known.has(r));
  const removed = Array.from(known).filter((r) => !scanned.includes(r));

  console.log(`[scan-contracts] Scanned ${scanned.length} upstream routes against ${known.size} registered contracts.`);
  if (removed.length > 0) {
    console.log(`[scan-contracts] Notice: ${removed.length} routes removed upstream.`);
  }
  if (missing.length > 0) {
    console.error(`[scan-contracts] CONTRACT DRIFT: ${missing.length} new unmapped upstream routes detected:`);
    for (const r of missing) console.error(`  - ${r}`);
    process.exit(1);
  }
  console.log('[scan-contracts] PASS: 100% of upstream routes are accounted for.');
}
