import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { createRuntimeEsbuildPlugin } from '../runtime-esbuild-plugin.mjs';
import { buildUpstreamOverlay } from '../pack-overlay.mjs';

/**
 * Compiles thin browser shim, real upstream Express backend bundle with metafile
 * dependency-leak verification, read-only VFS overlay JSON, and lazy chunks.
 */
export async function buildRuntimeBundles({
  rootDir,
  target,
  upstreamDir,
  upstreamNodeModules,
  distWeb,
  brandName,
  upstreamBrand,
  dbName,
  shimFilename,
  pkgVersion,
}) {
  const shimOutPath = path.join(distWeb, shimFilename);
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'src', 'shim', 'entry.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    define: {
      __PURELUKER_TARGET_ID__: JSON.stringify(target.id),
      __PURELUKER_TARGET_BRAND__: JSON.stringify(brandName),
      __PURELUKER_UPSTREAM_BRAND__: JSON.stringify(upstreamBrand),
      __PURELUKER_TARGET_DB_NAME__: JSON.stringify(dbName),
      __PURELUKER_VERSION__: JSON.stringify(pkgVersion),
      __PURELUKER_BRAND_LINKS__: JSON.stringify(target.brandLinks || {}),
    },
    outfile: shimOutPath,
  });

  const backendEntry = path.join(rootDir, 'src', 'runtime', 'targets', `${target.id}.ts`);
  if (!fs.existsSync(backendEntry)) {
    throw new Error(`Missing runtime target entry: ${backendEntry}`);
  }
  const backendOutPath = path.join(distWeb, 'pureluker-backend.js');
  const backendBuild = await esbuild.build({
    entryPoints: [backendEntry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    metafile: true,
    nodePaths: [upstreamNodeModules],
    inject: [path.join(rootDir, 'src', 'runtime', 'shims', 'globals-inject.ts')],
    plugins: [createRuntimeEsbuildPlugin(upstreamDir)],
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    outfile: backendOutPath,
    logLevel: 'warning',
  });

  // Assert no heavy lazy chunk or accidental Node built-in external leaked into backend bundle
  const leakedInput = Object.keys(backendBuild.metafile?.inputs || {}).find(
    (k) => /(?:^|\/)(?:js-tiktoken|just-bash\/dist\/bundle)\//.test(k),
  );
  if (leakedInput) {
    throw new Error(`Heavy lazy dependency leaked into pureluker-backend.js: ${leakedInput}`);
  }

  const backendSizeMb = (fs.statSync(backendOutPath).size / 1024 / 1024).toFixed(2);
  console.log(`[build:${target.id}] Bundled real upstream backend: pureluker-backend.js (${backendSizeMb} MB)`);

  const overlay = buildUpstreamOverlay(upstreamDir, target.id);
  const overlayOutPath = path.join(distWeb, 'pureluker-overlay.json');
  fs.writeFileSync(overlayOutPath, JSON.stringify(overlay), 'utf8');
  const overlaySizeKb = (fs.statSync(overlayOutPath).size / 1024).toFixed(1);
  console.log(`[build:${target.id}] Packed upstream VFS overlay: pureluker-overlay.json (${overlaySizeKb} KB, ${Object.keys(overlay.files || overlay).length} files)`);

  if (target.emitUniversalShim) {
    fs.copyFileSync(shimOutPath, path.join(distWeb, 'pure-shim.js'));
    console.log('[build] Emitted universal parasitic shim: dist/web/pure-shim.js');
  }

  await esbuild.build({
    stdin: {
      contents: `export { getEncoding } from "js-tiktoken";`,
      resolveDir: rootDir,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    outfile: path.join(distWeb, 'tiktoken.browser.js'),
  });
  console.log('[build] Bundled lazy tokenizer chunk: tiktoken.browser.js');

  const justBashEntry = path.join(upstreamNodeModules, 'just-bash', 'dist', 'bundle', 'browser.js');
  if (fs.existsSync(justBashEntry)) {
    await esbuild.build({
      stdin: {
        contents: `export { Bash, InMemoryFs } from "just-bash/browser";`,
        resolveDir: upstreamDir,
        loader: 'js',
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      nodePaths: [upstreamNodeModules],
      plugins: [
        {
          name: 'stub-node-zlib',
          setup(build) {
            build.onResolve({ filter: /^node:zlib$/ }, () => ({ path: 'zlib-stub', namespace: 'stub' }));
            build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
              contents:
                'export const constants = {};' +
                'export function gunzipSync() { throw new Error("gunzipSync is unavailable in browser virtual bash"); }' +
                'export function gzipSync() { throw new Error("gzipSync is unavailable in browser virtual bash"); }',
              loader: 'js',
            }));
          },
        },
      ],
      define: { 'process.env.NODE_ENV': '"production"' },
      outfile: path.join(distWeb, 'just-bash.browser.js'),
    });
    console.log('[build] Bundled lazy virtual Bash chunk: just-bash.browser.js');
  }
}
