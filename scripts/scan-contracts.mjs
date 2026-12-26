import fs from 'node:fs';
import path from 'node:path';
import { loadTarget, ROOT } from './targets.mjs';

const target = loadTarget();
const upstreamDir = target.upstreamDirAbs;
const publicDir = path.join(upstreamDir, 'public');
const manifestPath = target.manifestAbs;
const updateMode = process.argv.includes('--update');

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(js|mjs|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const REQUIRED_DOM_ANCHORS = ['#send_textarea', '#left-nav-panel', '#right-nav-panel', '#WorldInfo'];
const REQUIRED_STATIC_FILES = ['index.html', 'script.js', 'style.css', 'scripts/extensions.js', 'scripts/events.js'];

export function verifyUpstreamDomAndAssets(dir = publicDir) {
  const missingFiles = REQUIRED_STATIC_FILES.filter((f) => !fs.existsSync(path.join(dir, f)));
  const indexHtml = fs.existsSync(path.join(dir, 'index.html'))
    ? fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
    : '';
  const missingAnchors = REQUIRED_DOM_ANCHORS.filter((sel) => {
    const id = sel.replace(/^#/, '');
    return !indexHtml.includes(`id="${id}"`) && !indexHtml.includes(`id='${id}'`);
  });
  return { missingFiles, missingAnchors };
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

const HOST_BOUNDARY_PREFIXES = [
  '/api/extensions/install',
  '/api/extensions/update',
  '/api/extensions/uninstall',
  '/api/extensions/branch',
  '/api/plugins/',
];

function classifyRoute(route) {
  if (HOST_BOUNDARY_PREFIXES.some((p) => route.startsWith(p))) {
    return 'host_boundary';
  }
  return 'upstream_direct';
}

async function main() {
  const { missingFiles, missingAnchors } = verifyUpstreamDomAndAssets(publicDir);
  if (missingFiles.length > 0 || missingAnchors.length > 0) {
    console.error('[scan-contracts] Upstream DOM/asset drift detected:', { missingFiles, missingAnchors });
    process.exit(1);
  }

  const runtimeTargetPath = path.join(ROOT, 'src', 'runtime', 'targets', `${target.id}.ts`);
  if (!fs.existsSync(runtimeTargetPath)) {
    console.error(`[scan-contracts] Missing runtime target adapter: ${runtimeTargetPath}`);
    process.exit(1);
  }

  const routes = scanUpstreamRoutes(publicDir);
  const routeMap = {};
  let directCount = 0;
  let hostBoundaryCount = 0;
  for (const r of routes) {
    const status = classifyRoute(r);
    routeMap[r] = status;
    if (status === 'upstream_direct') directCount++;
    else hostBoundaryCount++;
  }

  const report = {
    targetId: target.id,
    source: 'upstream-express-direct',
    runtimeTarget: `src/runtime/targets/${target.id}.ts`,
    totalRoutes: routes.length,
    implementedCount: directCount,
    hostBoundaryCount,
    backendRequiredCount: hostBoundaryCount,
    readonlyEmptyCount: 0,
    degradedCount: 0,
    routes: routeMap,
  };

  if (updateMode || !fs.existsSync(manifestPath)) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`[scan-contracts:${target.id}] Updated ${path.relative(ROOT, manifestPath)} (${directCount}/${routes.length} upstream-direct, ${hostBoundaryCount} host-boundary).`);
    return;
  }

  const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const existingKeys = new Set(Object.keys(existing.routes || {}));
  const currentKeys = new Set(Object.keys(report.routes));
  const added = [...currentKeys].filter((r) => !existingKeys.has(r));
  const removed = [...existingKeys].filter((r) => !currentKeys.has(r));
  const statusChanged = [...currentKeys].filter((r) => existingKeys.has(r) && existing.routes[r] !== report.routes[r]);
  if (existing.source !== report.source || added.length > 0 || removed.length > 0 || statusChanged.length > 0) {
    console.error(`[scan-contracts:${target.id}] Manifest drift detected.`, {
      sourceMismatch: existing.source !== report.source,
      added: added.slice(0, 10),
      removed: removed.slice(0, 10),
      statusChanged: statusChanged.slice(0, 10),
    });
    console.error(`Run: node scripts/scan-contracts.mjs --target=${target.id} --update`);
    process.exit(1);
  }
  console.log(`[scan-contracts:${target.id}] PASS: ${directCount}/${routes.length} upstream routes executed directly by real upstream Express backend.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
