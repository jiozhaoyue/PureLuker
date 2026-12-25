import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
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

async function loadRouterMetadata() {
  const tmpFile = path.join(os.tmpdir(), `pureluker-router-scan-${process.pid}.mjs`);
  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { createVirtualApp } from './src/shim/router.ts';
          export { PURELUKER_CAPABILITIES, READ_ONLY_EMPTY_ROUTES, matchBackendRequiredCapability } from './src/shim/capabilities.ts';
        `,
        resolveDir: ROOT,
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node18',
      outfile: tmpFile,
    });
    const mod = await import(`${pathToFileURL(tmpFile).href}?t=${Date.now()}`);
    const app = mod.createVirtualApp();
    const registered = new Set();
    const paramPatterns = [];
    for (const r of app.routes) {
      if (!r.path || r.path === '/api/*') continue;
      if (r.path.includes(':')) {
        const re = new RegExp(`^${r.path.replace(/:[^/]+/g, '[^/]+')}$`);
        paramPatterns.push(re);
      } else {
        registered.add(r.path);
      }
    }
    const readOnlyEmpty = new Set(mod.READ_ONLY_EMPTY_ROUTES.map((e) => e.prefix));
    return {
      registered,
      paramPatterns,
      readOnlyEmpty,
      matchBackendRequired: mod.matchBackendRequiredCapability,
    };
  } finally {
    try {
      fs.rmSync(tmpFile, { force: true });
    } catch {}
  }
}

function classifyRoute(route, meta) {
  if (meta.readOnlyEmpty.has(route)) {
    return 'readonly_empty';
  }
  if (meta.registered.has(route) || meta.paramPatterns.some((re) => re.test(route))) {
    return 'implemented';
  }
  if (route.endsWith('/')) {
    const hasChild = Array.from(meta.registered).some((r) => r.startsWith(route));
    if (hasChild) return 'implemented';
  }
  if (meta.matchBackendRequired(route)) {
    return 'backend_required';
  }
  return 'degraded';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const scanned = scanUpstreamRoutes();
  const meta = await loadRouterMetadata();

  const routesObj = {};
  const counts = { implemented: 0, readonly_empty: 0, backend_required: 0, degraded: 0 };
  for (const r of scanned) {
    const status = classifyRoute(r, meta);
    routesObj[r] = status;
    counts[status]++;
  }

  if (updateMode || !fs.existsSync(manifestPath)) {
    const manifest = {
      generatedAt: new Date().toISOString(),
      source: 'actual-hono-router-routes',
      totalRoutes: scanned.length,
      implementedCount: counts.implemented,
      readonlyEmptyCount: counts.readonly_empty,
      backendRequiredCount: counts.backend_required,
      degradedCount: counts.degraded,
      routes: routesObj,
    };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `[scan-contracts] Updated route-manifest.json (actual routes): ${manifest.totalRoutes} total | ${counts.implemented} implemented | ${counts.readonly_empty} readonly_empty | ${counts.backend_required} backend_required (501) | ${counts.degraded} degraded`,
    );
    process.exit(0);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const known = new Set(Object.keys(manifest.routes || {}));
  const missing = scanned.filter((r) => !known.has(r));
  const removed = Array.from(known).filter((r) => !scanned.includes(r));
  const drifted = scanned.filter((r) => manifest.routes[r] && manifest.routes[r] !== routesObj[r]);

  console.log(
    `[scan-contracts] Scanned ${scanned.length} upstream routes (actual: ${counts.implemented} impl / ${counts.readonly_empty} empty / ${counts.backend_required} 501 / ${counts.degraded} degraded).`,
  );
  if (removed.length > 0) {
    console.log(`[scan-contracts] Notice: ${removed.length} routes removed upstream.`);
  }
  if (missing.length > 0) {
    console.error(`[scan-contracts] CONTRACT DRIFT: ${missing.length} new unmapped upstream routes detected:`);
    for (const r of missing) console.error(`  - ${r}`);
    process.exit(1);
  }
  if (drifted.length > 0) {
    console.error(`[scan-contracts] STATUS DRIFT: ${drifted.length} routes no longer match actual Hono router (run node scripts/scan-contracts.mjs --update):`);
    for (const r of drifted.slice(0, 20)) console.error(`  - ${r}: manifest=${manifest.routes[r]} actual=${routesObj[r]}`);
    process.exit(1);
  }
  console.log('[scan-contracts] PASS: 100% of upstream routes match actual Hono router implementation.');
}
