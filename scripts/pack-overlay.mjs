import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export function buildUpstreamOverlay(upstreamDirAbs, targetId = 'luker') {
  const files = {};
  const req = createRequire(path.join(upstreamDirAbs, 'package.json'));
  const yaml = req('yaml');

  function addFile(vfsPath, absPath) {
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return;
    files[vfsPath] = fs.readFileSync(absPath).toString('base64');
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

  addFile('/app/package.json', path.join(upstreamDirAbs, 'package.json'));
  walkDir(path.join(upstreamDirAbs, 'default'), '/app/default', (vfsP) => !vfsP.startsWith('/app/default/content/backgrounds/') && !vfsP.startsWith('/app/default/content/Seraphina/'));
  walkDir(
    path.join(upstreamDirAbs, 'public', 'scripts', 'extensions'),
    '/app/public/scripts/extensions',
    (vfsP) => vfsP.endsWith('/manifest.json'),
  );

  // Merge browser-safe overrides into default/config.yaml cleanly without duplicate keys
  const defaultCfgPath = path.join(upstreamDirAbs, 'default', 'config.yaml');
  const cfg = fs.existsSync(defaultCfgPath) ? (yaml.parse(fs.readFileSync(defaultCfgPath, 'utf8')) || {}) : {};
  cfg.listen = false;
  cfg.whitelistMode = false;
  cfg.basicAuthMode = false;
  cfg.enableUserAccounts = false;
  cfg.disableCsrfProtection = true;
  cfg.skipContentCheck = true;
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

  addFile('/app/public/img/ai4.png', path.join(upstreamDirAbs, 'public', 'img', 'ai4.png'));
  addFile('/app/public/img/five.png', path.join(upstreamDirAbs, 'public', 'img', 'five.png'));

  return files;
}
