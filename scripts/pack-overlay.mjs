import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export function buildUpstreamOverlay(upstreamDirAbs, targetId = 'luker') {
  const files = {};
  const req = createRequire(path.join(upstreamDirAbs, 'package.json'));
  const yaml = req('yaml');
  const rootDir = path.resolve(upstreamDirAbs, '..');
  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootPkg = fs.existsSync(rootPkgPath) ? JSON.parse(fs.readFileSync(rootPkgPath, 'utf8')) : null;

  function addFile(vfsPath, absPath) {
    let fd;
    try {
      fd = fs.openSync(absPath, 'r');
      if (!fs.fstatSync(fd).isFile()) return;
      files[vfsPath] = fs.readFileSync(fd).toString('base64');
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  function walkDir(absDir, vfsPrefix, filterFn = null) {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const abs = path.join(absDir, entry.name);
      const vfsP = `${vfsPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'third-party') continue;
        walkDir(abs, vfsP, filterFn);
      } else if (entry.isFile()) {
        if (!filterFn || filterFn(vfsP, abs)) addFile(vfsP, abs);
      }
    }
  }

  const upstreamPkgPath = path.join(upstreamDirAbs, 'package.json');
  if (fs.existsSync(upstreamPkgPath)) {
    const pkgData = JSON.parse(fs.readFileSync(upstreamPkgPath, 'utf8'));
    if (targetId === 'luker') {
      pkgData.repository = {
        type: 'git',
        url: 'https://github.com/jiozhaoyue/PureLuker.git',
      };
      if (rootPkg?.version) {
        pkgData.purelukerVersion = rootPkg.version;
      }
    }
    files['/app/package.json'] = Buffer.from(JSON.stringify(pkgData, null, 2), 'utf8').toString('base64');
  }

  walkDir(
    path.join(upstreamDirAbs, 'default'),
    '/app/default',
    (vfsP) => !vfsP.startsWith('/app/default/content/backgrounds/') && !vfsP.startsWith('/app/default/content/Seraphina/'),
  );
  walkDir(
    path.join(upstreamDirAbs, 'public', 'scripts', 'extensions'),
    '/app/public/scripts/extensions',
    (vfsP) => vfsP.endsWith('/manifest.json'),
  );
  walkDir(path.join(upstreamDirAbs, 'public', 'img'), '/app/public/img');

  // Merge browser-safe overrides into default/config.yaml cleanly without duplicate keys
  const defaultCfgPath = path.join(upstreamDirAbs, 'default', 'config.yaml');
  const cfg = fs.existsSync(defaultCfgPath) ? (yaml.parse(fs.readFileSync(defaultCfgPath, 'utf8')) || {}) : {};
  cfg.listen = false;
  cfg.whitelistMode = false;
  cfg.basicAuthMode = false;
  cfg.enableUserAccounts = false;
  cfg.disableCsrfProtection = true;
  cfg.enableCorsProxy = true;
  cfg.skipContentCheck = false;
  cfg.performance = { ...(cfg.performance || {}), lazyLoadCharacters: false, useDiskCache: false };
  cfg.browserLaunch = { ...(cfg.browserLaunch || {}), enabled: false };
  cfg.extensions = {
    ...(cfg.extensions || {}),
    enabled: true,
    autoUpdate: false,
    models: { ...(cfg.extensions?.models || {}), autoDownload: false },
  };
  cfg.requestProxy = { ...(cfg.requestProxy || {}), enabled: false };
  files['/app/config.yaml'] = Buffer.from(yaml.stringify(cfg), 'utf8').toString('base64');

  return files;
}
