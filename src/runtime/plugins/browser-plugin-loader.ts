import { Buffer } from 'node:buffer';
import * as path from '../shims/path.js';
import { vfs } from '../vfs/index.js';

export interface BrowserPluginReport {
  id: string;
  entry: string;
  status: 'loaded' | 'unsupported_native' | 'error';
  reason?: string;
}

const NATIVE_ONLY_IMPORT_RE =
  /(?:from\s+|require\s*\(\s*)['"](?:node:)?(?:child_process|worker_threads|cluster|net|tls|dgram|http2|sqlite3|better-sqlite3|sharp|puppeteer|playwright|mysql2|pg|fs-ext|addon|[^'"]*\.node)['"]/;

const NATIVE_ONLY_DEPS = new Set([
  'better-sqlite3',
  'sqlite3',
  'sharp',
  'puppeteer',
  'playwright',
  'playwright-core',
  'mysql2',
  'pg',
  'canvas',
  'node-pty',
  'fsevents',
]);

/**
 * Inspects `/app/plugins/*` inside VFS and attempts to load pure-JS ESM server
 * plugins that export `{ info, init }` onto `/api/plugins/<id>`.
 * Plugins declaring native/Node-only dependencies are reported honestly as
 * `unsupported_native` instead of silently failing or faking success.
 */
export async function loadBrowserServerPlugins(
  app: any,
  pluginsDir = '/app/plugins',
): Promise<BrowserPluginReport[]> {
  const reports: BrowserPluginReport[] = [];
  if (!vfs.existsSync(pluginsDir)) return reports;

  let entries: string[] = [];
  try {
    entries = vfs.readdirSync(pluginsDir) as string[];
  } catch {
    return reports;
  }

  const expressMod = await import('express').catch(() => null);
  const express = expressMod ? ((expressMod as any).default || expressMod) : null;

  for (const name of entries) {
    if (!name || name.startsWith('.')) continue;
    const pluginDir = path.join(pluginsDir, name);
    try {
      if (!vfs.statSync(pluginDir)?.isDirectory()) continue;
    } catch {
      continue;
    }

    const pkgPath = path.join(pluginDir, 'package.json');
    let mainFile = 'index.js';
    let pluginId = name;
    let pkgType = '';
    let deps: Record<string, string> = {};

    if (vfs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(vfs.readFileSync(pkgPath, 'utf8'));
        if (typeof pkg.main === 'string' && pkg.main.trim()) mainFile = pkg.main.trim();
        if (typeof pkg.name === 'string' && pkg.name.trim()) pluginId = pkg.name.trim().replace(/^@[^/]+\//, '');
        if (typeof pkg.type === 'string') pkgType = pkg.type.trim().toLowerCase();
        deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) };
      } catch (err) {
        reports.push({ id: pluginId, entry: mainFile, status: 'error', reason: `Invalid package.json: ${String(err)}` });
        continue;
      }
    }

    if (mainFile.toLowerCase().endsWith('.cjs') || (pkgType === 'commonjs' && !mainFile.toLowerCase().endsWith('.mjs'))) {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'unsupported_native',
        reason: 'CommonJS server plugins require Node runtime; ESM pure-JS plugins only.',
      });
      continue;
    }

    const nativeDep = Object.keys(deps).find((d) => NATIVE_ONLY_DEPS.has(d));
    if (nativeDep) {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'unsupported_native',
        reason: `Requires native/Node-only dependency "${nativeDep}"; switch to native or host mode.`,
      });
      continue;
    }

    const entryPath = path.resolve(pluginDir, mainFile);
    if (!vfs.existsSync(entryPath)) {
      reports.push({ id: pluginId, entry: mainFile, status: 'error', reason: `Entry file not found: ${mainFile}` });
      continue;
    }

    const source = vfs.readFileSync(entryPath, 'utf8') as string;
    const nativeHit = source.match(NATIVE_ONLY_IMPORT_RE);
    if (nativeHit) {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'unsupported_native',
        reason: `Imports Node-only module (${nativeHit[0].trim()}); switch to native or host mode.`,
      });
      continue;
    }

    if (/\brequire\s*\(/.test(source)) {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'unsupported_native',
        reason: 'CommonJS require() server plugins require Node runtime; ESM pure-JS plugins only.',
      });
      continue;
    }

    if (typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'unsupported_native',
        reason: 'Browser Blob ESM loader unavailable in this environment.',
      });
      continue;
    }

    const useDataUrl = typeof window === 'undefined' && typeof process !== 'undefined' && process.env?.PURELUKER_BROWSER !== '1';
    const moduleUrl = useDataUrl
      ? `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
      : URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const mod = await import(/* @vite-ignore */ moduleUrl);
      const initFn = mod?.init || mod?.default?.init;
      const id = String(mod?.info?.id || mod?.default?.info?.id || pluginId).replace(/[^a-zA-Z0-9._-]/g, '-');
      if (typeof initFn !== 'function') {
        reports.push({ id, entry: mainFile, status: 'error', reason: 'Plugin does not export an init(router) function.' });
        continue;
      }
      const router = typeof express?.Router === 'function' ? express.Router() : null;
      if (!router) {
        reports.push({ id, entry: mainFile, status: 'error', reason: 'Express Router unavailable.' });
        continue;
      }
      await initFn(router);
      app.use(`/api/plugins/${id}`, router);
      reports.push({ id, entry: mainFile, status: 'loaded' });
    } catch (err) {
      reports.push({
        id: pluginId,
        entry: mainFile,
        status: 'error',
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (!useDataUrl) URL.revokeObjectURL(moduleUrl);
    }
  }

  return reports;
}
