import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * Prepares upstream `public/` assets, runs upstream dual-stage frontend bundler
 * (or SillyTavern esbuild vendor fallback), normalizes unbundled root-relative paths,
 * and applies dynamic i18n branding across `locales/*.json`.
 */
export async function stageUpstreamAssets({
  rootDir,
  target,
  upstreamDir,
  upstreamPublic,
  upstreamNodeModules,
  distWeb,
  brandName,
  upstreamBrand,
  useCache = true,
}) {
  if (!fs.existsSync(path.join(upstreamPublic, 'index.html'))) {
    throw new Error(`Upstream public/ not found at ${upstreamPublic}. Run npm run fetch-upstream -- --target=${target.id} first.`);
  }

  // 0. Ensure upstream JS dependencies are installed (no native compilation needed)
  if (fs.existsSync(path.join(upstreamDir, 'package-lock.json')) && !fs.existsSync(path.join(upstreamNodeModules, 'lodash'))) {
    console.log(`[build:${target.id}] Installing upstream JS dependencies (--omit=dev --ignore-scripts)...`);
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: upstreamDir,
      stdio: 'inherit',
    });
  }

  fs.rmSync(distWeb, { recursive: true, force: true });
  fs.mkdirSync(distWeb, { recursive: true });

  // 1. Copy upstream public/ intact into dist/web/
  fs.cpSync(upstreamPublic, distWeb, { recursive: true });

  // Ensure dynamic user.css exists so index.html never 404s on static hosts
  const userCssPath = path.join(distWeb, 'css', 'user.css');
  fs.mkdirSync(path.dirname(userCssPath), { recursive: true });
  try {
    fs.writeFileSync(userCssPath, '/* PureLuker user stylesheet */\n', { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if (err && err.code !== 'EEXIST') throw err;
  }

  // 1b. Replace oversized upstream silent-keepalive.m4a (14.5 MB, 10min stereo AAC)
  // BEFORE frontend bundling so bundled chunks reference silence.mp3 (2.6 KB).
  const keepAliveJsPath = path.join(distWeb, 'scripts', 'luker-keep-alive.js');
  const oversizedAudioPath = path.join(distWeb, 'sounds', 'silent-keepalive.m4a');
  const tinySilencePath = path.join(distWeb, 'sounds', 'silence.mp3');
  if (fs.existsSync(oversizedAudioPath) && fs.existsSync(tinySilencePath)) {
    try {
      const kaRaw = fs.readFileSync(keepAliveJsPath, 'utf8');
      if (kaRaw.includes('silent-keepalive.m4a')) {
        fs.writeFileSync(keepAliveJsPath, kaRaw.replace(/silent-keepalive\.m4a/g, 'silence.mp3'), 'utf8');
        fs.rmSync(oversizedAudioPath, { force: true });
        console.log('[build] Replaced 14.5 MB silent-keepalive.m4a with upstream 2.6 KB silence.mp3');
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
  }

  // 1c. Ensure legacy window._ (lodash) is exposed BEFORE bundling lib.js into app.core / lib.js
  const srcLibJsPath = path.join(distWeb, 'lib.js');
  try {
    const libRaw = fs.readFileSync(srcLibJsPath, 'utf8');
    if (!/window\._\s*=|globalThis\._\s*=/.test(libRaw) && /installHljsAutoDetectGuard\(hljs\);/.test(libRaw)) {
      fs.writeFileSync(
        srcLibJsPath,
        libRaw.replace(
          'installHljsAutoDetectGuard(hljs);',
          "installHljsAutoDetectGuard(hljs);\nif (typeof window !== 'undefined' && !('_' in window)) { window._ = lodash; }",
        ),
        'utf8',
      );
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  // 2. Reuse upstream dual-stage frontend bundler (Webpack + Rollup WASM + Terser) when present (Luker),
  //    or bundle SillyTavern's webpack-style public/lib.js when targeting SillyTavern.
  const upstreamBundlerEntry = path.join(upstreamDir, 'src', 'frontend-bundles', 'index.js');
  const upstreamRendererEntry = path.join(upstreamDir, 'src', 'frontend-bundles', 'index-html-renderer.js');
  const upstreamFacadesEntry = path.join(upstreamDir, 'src', 'frontend-bundles', 'facades.js');
  const bundledFacadeFiles = new Set();
  let frontendManifest = null;

  if (fs.existsSync(upstreamBundlerEntry) && fs.existsSync(upstreamRendererEntry)) {
    const bundleTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pureluker-fe-'));
    const bundlePublicDir = path.join(bundleTmpRoot, 'public');
    const bundleOutDir = path.join(bundleTmpRoot, 'output');
    const bundleCacheDir = useCache
      ? path.join(rootDir, '.cache', 'webpack', target.id)
      : path.join(bundleTmpRoot, 'cache');
    fs.mkdirSync(bundleCacheDir, { recursive: true });
    try {
      fs.cpSync(distWeb, bundlePublicDir, { recursive: true });
      if (fs.existsSync(upstreamNodeModules)) {
        fs.symlinkSync(upstreamNodeModules, path.join(bundleTmpRoot, 'node_modules'), 'dir');
      }
      const [{ runFrontendBuild }, { renderBundledIndexHtml }, { synthesizeFacadeSource }] = await Promise.all([
        import(pathToFileURL(upstreamBundlerEntry).href),
        import(pathToFileURL(upstreamRendererEntry).href),
        import(pathToFileURL(upstreamFacadesEntry).href),
      ]);

      console.log(`[build:${target.id}] Running upstream dual-stage frontend bundler (Webpack + Rollup WASM + Terser)...`);
      const result = await runFrontendBuild({
        forceDist: true,
        pruneCache: false,
        minify: true,
        publicDir: bundlePublicDir,
        outputDir: bundleOutDir,
        cacheDir: bundleCacheDir,
        forceRebuild: true,
      });
      frontendManifest = result.manifest;

      const assetsOutDir = path.join(distWeb, '_assets');
      fs.mkdirSync(assetsOutDir, { recursive: true });

      // Copy flat content-hashed chunks to dist/web/_assets/ and make intra-chunk /_assets/ refs relative (./)
      for (const fileName of frontendManifest.files || []) {
        const srcFile = path.join(bundleOutDir, fileName);
        const dstFile = path.join(assetsOutDir, fileName);
        let content = fs.readFileSync(srcFile, 'utf8');
        if (fileName.endsWith('.js') || fileName.endsWith('.mjs')) {
          content = content
            .replace(/(['"`])\/_assets\//g, '$1./')
            .replace(
              /([=:(\s])(['"`])\/((?:css|img|sounds|lib|webfonts|scripts\/extensions)\/[^'"`\s)]+\.(?:css|js|mjs|json|png|jpg|jpeg|webp|svg|woff2?|ttf|mp3|mp4|wasm))\2(?!\s*[!=]==)/g,
              '$1$2./$3$2',
            )
            .replace(/([=:(\s]|return\s*)`\/(scripts\/extensions|css|img)\/\$\{/g, '$1`./$2/${');
        }
        fs.writeFileSync(dstFile, content, 'utf8');
      }

      // Guard browser-only SVGInject IIFE (}(window,document)) in lib.core bundle so non-window contexts never throw ReferenceError
      const libCoreRel = String(frontendManifest.bundles?.libCore || '').replace(/^\/+/, '');
      if (libCoreRel) {
        const libCoreOut = path.join(distWeb, libCoreRel);
        try {
          const raw = fs.readFileSync(libCoreOut, 'utf8');
          const patched = raw.replace(
            /\("SVGInject"\);"object"==typeof e\.exports&&\(e\.exports=F\)\}\(window,document\)/g,
            '("SVGInject");"object"==typeof e.exports&&(e.exports=F)}(typeof window!=="undefined"?window:globalThis,typeof document!=="undefined"?document:undefined)',
          );
          if (patched !== raw) {
            fs.writeFileSync(libCoreOut, patched, 'utf8');
            console.log(`[build:${target.id}] Guarded SVGInject window reference in ${libCoreRel}`);
          }
        } catch (err) {
          if (err && err.code !== 'ENOENT') throw err;
        }
      }

      fs.writeFileSync(path.join(assetsOutDir, 'asset-manifest.json'), `${JSON.stringify(frontendManifest, null, 2)}\n`, 'utf8');

      for (const [key, legacyFile] of [
        ['libCore', 'lib.core.bundle.js'],
        ['libOptional', 'lib.optional.bundle.js'],
        ['codemirror', 'codemirror.bundle.js'],
      ]) {
        const srcWrapper = path.join(bundleOutDir, legacyFile);
        const bundleRel = String(frontendManifest.bundles?.[key] || '').replace(/^\/_assets\//, './_assets/');
        if (fs.existsSync(srcWrapper) && bundleRel) {
          let code = fs.readFileSync(srcWrapper, 'utf8');
          code = code.replace(/\/_assets\/[^\s'"`]+/g, bundleRel);
          fs.writeFileSync(path.join(distWeb, legacyFile), code, 'utf8');
        }
      }

      for (const [origPath, facadeEntry] of Object.entries(frontendManifest.facades || {})) {
        const cleanRel = origPath.replace(/^\/+/, '');
        const origFacadeSrc = synthesizeFacadeSource(facadeEntry);

        const facadeRelDir = path.posix.dirname(cleanRel);
        const fDepth = 3 + (facadeRelDir === '.' ? 0 : facadeRelDir.split('/').length);
        const fRelAssetsPrefix = '../'.repeat(fDepth) + '_assets/';
        const hashedFacadePath = path.join(assetsOutDir, 'f', facadeEntry.hash, cleanRel);
        fs.mkdirSync(path.dirname(hashedFacadePath), { recursive: true });
        fs.writeFileSync(hashedFacadePath, origFacadeSrc.replace(/\/_assets\//g, fRelAssetsPrefix), 'utf8');

        const inPlaceDepth = facadeRelDir === '.' ? 0 : facadeRelDir.split('/').length;
        const inPlacePrefix = (inPlaceDepth === 0 ? './' : '../'.repeat(inPlaceDepth)) + '_assets/';
        const inPlacePath = path.join(distWeb, cleanRel);
        fs.mkdirSync(path.dirname(inPlacePath), { recursive: true });
        fs.writeFileSync(inPlacePath, origFacadeSrc.replace(/\/_assets\//g, inPlacePrefix), 'utf8');
        bundledFacadeFiles.add(cleanRel);
      }

      const rawHtml = fs.readFileSync(path.join(distWeb, 'index.html'), 'utf8');
      const rendered = renderBundledIndexHtml({ rawHtml, manifest: frontendManifest });
      const staticBaseRe = new RegExp(`/_v/${frontendManifest.staticTreeHash}/`, 'g');

      let bundledHtml = rendered.html;
      bundledHtml = bundledHtml.replace(
        /(<script\s+type=["']importmap["']>)([\s\S]*?)(<\/script>)/i,
        (_m, openTag, jsonText, closeTag) => {
          const parsedMap = JSON.parse(jsonText);
          const nextImports = {};
          for (const [k, v] of Object.entries(parsedMap.imports || {})) {
            const nextK = k.startsWith('/') ? `.${k}` : k;
            const nextV = String(v).startsWith('/_assets/') ? `.${v}` : String(v);
            nextImports[nextK] = nextV;
          }
          return `${openTag}${JSON.stringify({ imports: nextImports })}${closeTag}`;
        },
      );
      const extBundlesObj = frontendManifest.bundles?.extensions || {};
      bundledHtml = bundledHtml.replace(
        /window\.__LUKER_ASSET_BASE__\s*=\s*[^;]+;\s*window\.__LUKER_EXT_BUNDLES__\s*=\s*[^;]+;/,
        `window.__LUKER_ASSET_BASE__ = ""; window.__LUKER_EXT_BUNDLES__ = Object.fromEntries(Object.entries(${JSON.stringify(extBundlesObj)}).map(function(e){var p=String(e[1]||"");if(p.startsWith("/"))p="."+p;else if(!p.startsWith("./")&&!/^https?:/.test(p))p="./"+p;return [e[0], new URL(p, document.baseURI).href];}));`,
      );
      bundledHtml = bundledHtml.replace(staticBaseRe, './');
      bundledHtml = bundledHtml.replace(/(["'])\/_assets\//g, '$1./_assets/');
      fs.writeFileSync(path.join(distWeb, 'index.html'), bundledHtml, 'utf8');

      const extCount = Object.keys(extBundlesObj).length;
      console.log(
        `[build:${target.id}] Upstream frontend bundles emitted: ${(frontendManifest.files || []).length} flat chunks (${extCount} built-in extensions bundled), ${bundledFacadeFiles.size} thin facades.`,
      );
    } finally {
      fs.rmSync(bundleTmpRoot, { recursive: true, force: true });
    }
  } else {
    const vendorEntries = [
      ['lib-bundle-core.js', 'lib.core.bundle.js'],
      ['lib-bundle-optional.js', 'lib.optional.bundle.js'],
      ['lib-bundle-codemirror.js', 'codemirror.bundle.js'],
    ];
    const vendorBuildResults = await Promise.all(
      vendorEntries.map(async ([srcName, outName]) => {
        const entryPath = path.join(upstreamPublic, srcName);
        if (!fs.existsSync(entryPath)) return null;
        await esbuild.build({
          entryPoints: [entryPath],
          bundle: true,
          format: 'esm',
          platform: 'browser',
          target: 'es2022',
          minify: true,
          nodePaths: [upstreamNodeModules],
          define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
          outfile: path.join(distWeb, outName),
        });
        return outName;
      }),
    );
    const stLibEntry = path.join(upstreamPublic, 'lib.js');
    if (vendorBuildResults.every((r) => r === null) && fs.existsSync(stLibEntry)) {
      const stLibSrc = fs.readFileSync(stLibEntry, 'utf8');
      if (/from\s+['"]lodash['"]/.test(stLibSrc)) {
        const patchedStLibSrc = /window\._\s*=|globalThis\._\s*=/.test(stLibSrc)
          ? stLibSrc
          : `${stLibSrc}\nif (typeof window !== 'undefined' && !('_' in window)) { window._ = lodash; }\n`;
        await esbuild.build({
          stdin: { contents: patchedStLibSrc, resolveDir: upstreamPublic, sourcefile: 'lib.js', loader: 'js' },
          bundle: true,
          format: 'esm',
          platform: 'browser',
          target: 'es2022',
          minify: true,
          nodePaths: [upstreamNodeModules],
          define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
          outfile: path.join(distWeb, 'lib.js'),
        });
        vendorBuildResults.push('lib.js');
      }
    }
    console.log('[build] Bundled upstream vendor modules:', vendorBuildResults.filter(Boolean).join(', '));
  }

  // 3. Rewrite root-relative static asset paths in remaining unbundled files in dist/web (.js, .mjs, .css, .html)
  const STATIC_PREFIXES =
    '(?:scripts/|lib/|css/|img/|webfonts/|locales/|sounds/|assets/|data/|default-user/|docs/|lib\\.core\\.bundle\\.js|lib\\.optional\\.bundle\\.js|codemirror\\.bundle\\.js|script\\.js|lib\\.js|init\\.js|style\\.css)';

  const SKIP_REWRITE = new Set([
    'pureluker-shim.js',
    'pure-shim.js',
    'pureluker-backend.js',
    'lib.core.bundle.js',
    'lib.optional.bundle.js',
    'codemirror.bundle.js',
    ...(frontendManifest ? [] : ['lib.js']),
  ]);

  const jsImportRe = new RegExp(`((?:from|import)\\s*\\(?\\s*['"\`])\\/(${STATIC_PREFIXES}[^'"\`]*['"\`])`, 'g');
  const jsDynamicPathRe = new RegExp(
    `(['"\`])\\/(${STATIC_PREFIXES}[^'"\`\\n]*\\.(?:js|mjs|css|json|png|jpg|jpeg|webp|svg|woff2?|ttf|wasm|html))(['"\`])`,
    'g',
  );
  const cssUrlRe = new RegExp(`(url\\(\\s*['"]?|@import\\s+['"])\\/(${STATIC_PREFIXES}[^'")\\s]+)`, 'g');
  const htmlAttrRe = new RegExp(`((?:href|src)=["'])\\/(${STATIC_PREFIXES}[^"']+)`, 'g');

  let rewrittenCount = 0;
  for (const filePath of walkFiles(distWeb)) {
    const relFromWeb = path.relative(distWeb, filePath).split(path.sep).join('/');
    if (SKIP_REWRITE.has(relFromWeb) || relFromWeb.startsWith('_assets/') || bundledFacadeFiles.has(relFromWeb)) continue;

    const ext = path.extname(filePath).toLowerCase();
    if (!['.js', '.mjs', '.css', '.html'].includes(ext)) continue;

    const dirRel = path.dirname(relFromWeb);
    const depth = dirRel === '.' ? 0 : dirRel.split('/').length;
    const relPrefix = depth === 0 ? './' : '../'.repeat(depth);

    const orig = fs.readFileSync(filePath, 'utf8');
    let next = orig;

    if (ext === '.js' || ext === '.mjs') {
      next = next.replace(jsImportRe, `$1${relPrefix}$2`);
      next = next.replace(jsDynamicPathRe, `$1./$2$3`);
      next = next.replace(/`\/scripts\/extensions\/\$/g, "`${globalThis.__PURELUKER_BASE_PATH__||'/'}scripts/extensions/$");
    } else if (ext === '.css') {
      next = next.replace(cssUrlRe, `$1${relPrefix}$2`);
    } else if (ext === '.html') {
      next = next.replace(htmlAttrRe, `$1${relPrefix}$2`);
    }

    if (next !== orig) {
      fs.writeFileSync(filePath, next, 'utf8');
      rewrittenCount++;
    }
  }
  console.log(`[build] Rewrote root-relative static paths in ${rewrittenCount} unbundled files for subpath portability.`);

  // 4. Full i18n dynamic branding replacement across ALL upstream locales/*.json
  const tmpBranding = path.join(os.tmpdir(), `pureluker-branding-${process.pid}.mjs`);
  try {
    await esbuild.build({
      entryPoints: [path.join(rootDir, 'src', 'shim', 'branding.ts')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node18',
      outfile: tmpBranding,
    });
    const { replaceBrandInLocaleObject } = await import(`${pathToFileURL(tmpBranding).href}?t=${Date.now()}`);
    const localesDir = path.join(distWeb, 'locales');
    if (fs.existsSync(localesDir)) {
      let localeFilesUpdated = 0;
      let totalReplacements = 0;
      for (const file of fs.readdirSync(localesDir)) {
        if (!file.endsWith('.json')) continue;
        const full = path.join(localesDir, file);
        const raw = fs.readFileSync(full, 'utf8');
        if (!raw.includes(upstreamBrand)) continue;
        const parsed = JSON.parse(raw);
        const next = replaceBrandInLocaleObject(parsed, upstreamBrand, brandName);
        const nextRaw = `${JSON.stringify(next, null, 2)}\n`;
        const beforeCount = (raw.match(new RegExp(`\\b${upstreamBrand}\\b`, 'g')) || []).length;
        const afterCount = (nextRaw.match(new RegExp(`\\b${upstreamBrand}\\b`, 'g')) || []).length;
        if (nextRaw !== raw) {
          fs.writeFileSync(full, nextRaw, 'utf8');
          localeFilesUpdated++;
          totalReplacements += Math.max(0, beforeCount - afterCount);
        }
      }
      console.log(`[build:${target.id}] Rebranded ${localeFilesUpdated} i18n locale files (${totalReplacements} brand tokens replaced, URLs & keys preserved).`);
    }
  } finally {
    try {
      fs.rmSync(tmpBranding, { force: true });
    } catch {}
  }

  // 5. Prune verified zero-reference dev/legacy files and superseded NotoSans .woff fallbacks.
  // In-place thin facades (scripts/**/*.js) and _assets/f/<hash>/* are intentionally retained:
  // importmap targets _assets/f/ for immutable caching while in-place facades preserve relative
  // imports from unbundled third-party community extensions.
  const deadStaticFiles = [
    'global.d.ts',
    'jsconfig.json',
    'lib-bundle-core.js',
    'lib-bundle-optional.js',
    'lib-bundle-codemirror.js',
    'st.ico',
    'st-launcher.ico',
    'scripts/lib/edits/README.md',
    'scripts/lib/edits/types.d.ts',
    'scripts/vendor/diffpatch/index.d.ts',
    'scripts/extensions/third-party/.gitkeep',
    'scripts/skills/.gitkeep',
  ];
  let prunedCount = 0;
  let prunedBytes = 0;
  for (const rel of deadStaticFiles) {
    const abs = path.join(distWeb, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      prunedBytes += fs.statSync(abs).size;
      fs.rmSync(abs, { force: true });
      prunedCount++;
    }
  }
  const notoDir = path.join(distWeb, 'webfonts', 'NotoSans');
  const notoCss = path.join(notoDir, 'stylesheet.css');
  try {
    const origCss = fs.readFileSync(notoCss, 'utf8');
    for (const file of fs.readdirSync(notoDir)) {
      if (!file.endsWith('.woff')) continue;
      const abs = path.join(notoDir, file);
      try {
        const st = fs.statSync(abs);
        if (st.isFile()) {
          prunedBytes += st.size;
          fs.rmSync(abs, { force: true });
          prunedCount++;
        }
      } catch (err) {
        if (err && err.code !== 'ENOENT') throw err;
      }
    }
    const nextCss = origCss.replace(/,\s*url\(['"]?[^'"\s)]+\.woff['"]?\)\s*format\(['"]woff['"]\)/gi, '');
    if (nextCss !== origCss) {
      fs.writeFileSync(notoCss, nextCss, 'utf8');
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  if (prunedCount > 0) {
    console.log(`[build:${target.id}] Pruned ${prunedCount} zero-ref dev/legacy files & .woff fallbacks (${(prunedBytes / 1024 / 1024).toFixed(2)} MB saved).`);
  }

  return { frontendManifest, bundledFacadeFiles };
}
