import { Buffer } from 'buffer';
import { vfs } from '../vfs/index.js';
import { createExpressBridge } from '../bridge/express-bridge.js';
import { loadBrowserServerPlugins } from '../plugins/browser-plugin-loader.js';
import {
  installGitHubExtensionViaCorsApi,
  parseGitHubRepoUrl,
  readExtensionGitMeta,
  checkGitHubExtensionVersionViaCorsApi,
  listGitHubExtensionBranchesViaCorsApi,
} from '../shims/github-archive-installer.js';
import * as path from '../shims/path.js';
import { readMultiUserConfig, writeMultiUserConfig, applySafeModeIfRequested, restoreSafeModeBackup, hasSafeModeBackup } from './runtime-config-helpers.js';
import { prepareEngineSlotSwitch } from './engine-slots.js';

if (!(globalThis as any).global) (globalThis as any).global = globalThis;
if (typeof (globalThis as any).setImmediate !== 'function') {
  (globalThis as any).setImmediate = (fn: (...args: any[]) => void, ...args: any[]) => setTimeout(fn, 0, ...args);
}
if (typeof (globalThis as any).clearImmediate !== 'function') {
  (globalThis as any).clearImmediate = (id: any) => clearTimeout(id);
}

export interface BootedBackend {
  handleRequest: (req: Request) => Promise<Response>;
  vfs: typeof vfs;
  flush: () => Promise<void>;
  targetId: 'luker' | 'sillytavern';
}

function hasCorsTransportAvailable(): boolean {
  try {
    const fn = (globalThis as Record<string, any>).__PURELUKER_DETECT_CORS__;
    if (typeof fn === 'function') {
      return Boolean(fn()?.cors);
    }
  } catch {}
  return false;
}

export async function bootLukerBackend(opts: {
  dbName: string;
  overlayFiles: Record<string, string>;
  onVaultLocked?: (helpers: { unlock: (passphrase: string) => Promise<boolean>; wipe: () => Promise<void> }) => Promise<void>;
}): Promise<BootedBackend> {
  const decodedOverlay: Record<string, Uint8Array> = {};
  for (const [p, b64] of Object.entries(opts.overlayFiles)) {
    decodedOverlay[p] = Buffer.from(b64, 'base64');
  }
  vfs.mountReadOnlyFiles(decodedOverlay);
  await vfs.hydrate(opts.dbName);
  if (vfs.getVaultStatus() === 'locked') {
    if (typeof opts.onVaultLocked === 'function') {
      await opts.onVaultLocked({
        unlock: async (passphrase: string) => {
          try {
            await vfs.unlockVault(passphrase);
            return vfs.getVaultStatus() === 'unlocked';
          } catch {
            return false;
          }
        },
        wipe: async () => {
          await vfs.wipeVault();
        },
      });
    } else {
      throw new Error('PURELUKER_VAULT_LOCKED');
    }
  }

  const dataRoot = '/app/data';
  if (!vfs.existsSync(dataRoot)) vfs.mkdirSync(dataRoot, { recursive: true });
  if (!vfs.existsSync('/tmp')) vfs.mkdirSync('/tmp', { recursive: true });
  if (!vfs.existsSync('/app/public/scripts/extensions/third-party')) {
    vfs.mkdirSync('/app/public/scripts/extensions/third-party', { recursive: true });
  }

  (globalThis as any).DATA_ROOT = dataRoot;
  const cliArgs = {
    dataRoot,
    configPath: '/app/config.yaml',
    listen: false,
    enableIPv4: true,
    enableIPv6: false,
    enableKeepAlive: true,
    enableCorsProxy: true,
    globalExtensionsPath: '/app/public/scripts/extensions/third-party',
    serverPluginsPath: '/app/plugins',
    backupsPath: '/app/backups',
    whitelistMode: false,
    basicAuthMode: false,
    enableUserAccounts: readMultiUserConfig(vfs, '/app/config.yaml').enableUserAccounts,
    disableCsrf: true,
    disableCsrfProtection: true,
  };
  (globalThis as any).COMMAND_LINE_ARGS = cliArgs;

  // Dynamic imports ensure VFS overlay & configPath are initialized BEFORE upstream modules evaluate getConfigValue()
  const constantsMod = await import('../../../.upstream/src/constants.js');
  const configInitMod = await import('../../../.upstream/src/config-init.js');

  constantsMod.setGlobalExtensionsDirectory(cliArgs.globalExtensionsPath);
  constantsMod.setServerPluginsDirectory(cliArgs.serverPluginsPath);
  constantsMod.setBackupsDirectory(cliArgs.backupsPath);

  configInitMod.initConfig(cliArgs.configPath);

  const [
    usersMod,
    storageMod,
    contentManagerMod,
    createAppMod,
    privateEndpointsMod,
    corsProxyMod,
  ] = await Promise.all([
    import('../../../.upstream/src/users.js'),
    import('../../../.upstream/src/storage/index.js'),
    import('../../../.upstream/src/endpoints/content-manager.js'),
    import('../../../.upstream/src/server/create-app.js'),
    import('../../../.upstream/src/server/private-endpoints.js'),
    import('../../../.upstream/src/middleware/corsProxy.js'),
  ]);

  await usersMod.initUserStorage(dataRoot);
  usersMod.ensurePublicDirectoriesExist();
  await storageMod.initStorage({
    directoriesByHandle: (handle: string) => usersMod.getUserDirectories(handle),
  } as any);
  usersMod.getUserDirectories('default-user');

  // Seed upstream default content (user-default.png, settings.json, themes, presets, etc.)
  const defaultSettingsPath = '/app/data/default-user/settings.json';
  const hadDefaultSettings = vfs.existsSync(defaultSettingsPath);
  try {
    const directories = await usersMod.getUserDirectoriesList();
    await contentManagerMod.checkForNewContent(directories);
  } catch (err) {
    console.warn('[PureLuker] Initial content seeding warning:', err);
  }

  // On pure static browser deployments, disable auto-probing localhost:7860 SD WebUI on first boot
  // (users running a local SD backend can re-enable Image Generation anytime in Extensions).
  if (!hadDefaultSettings && vfs.existsSync(defaultSettingsPath)) {
    try {
      const parsed = JSON.parse(vfs.readFileSync(defaultSettingsPath, 'utf8'));
      const extSettings = (parsed && typeof parsed.extension_settings === 'object' && parsed.extension_settings) || {};
      const disabled = Array.isArray(extSettings.disabledExtensions) ? extSettings.disabledExtensions : [];
      if (!disabled.includes('stable-diffusion')) {
        extSettings.disabledExtensions = [...disabled, 'stable-diffusion'];
        parsed.extension_settings = extSettings;
        vfs.writeFileSync(defaultSettingsPath, JSON.stringify(parsed, null, 4));
      }
    } catch (err) {
      console.warn('[PureLuker] Failed to seed static-mode default extension settings:', err);
    }
  }

  const safeModeActive = applySafeModeIfRequested(vfs, defaultSettingsPath);
  // Guarantee default user avatar exists inside default-user/User Avatars/ for /thumbnail?type=persona
  const defaultUserAvatarDst = '/app/data/default-user/User Avatars/user-default.png';
  if (!vfs.existsSync(defaultUserAvatarDst)) {
    const seedAvatar = vfs.existsSync('/app/default/content/user-default.png')
      ? '/app/default/content/user-default.png'
      : vfs.existsSync('/app/public/img/user-default.png')
        ? '/app/public/img/user-default.png'
        : null;
    if (seedAvatar) {
      vfs.mkdirSync('/app/data/default-user/User Avatars', { recursive: true });
      vfs.writeFileSync(defaultUserAvatarDst, vfs.readFileSync(seedAvatar));
    }
  }

  const corsProxyMiddleware = corsProxyMod.default;
  const { app, apply404Middleware } = await createAppMod.createServerApp({
    cliArgs: cliArgs as any,
    dataRoot,
    configureLanListener: false,
    mountPrivateEndpoints: true,
    setupPrivateEndpointsImpl: (targetApp: any) => {
      // Compatibility alias for extensions (e.g. LittleWhiteBox) probing /cors/<url>
      targetApp.all('/cors/:url(*)', (req: any, res: any, next: any) => {
        if (!req.params?.url && typeof req.originalUrl === 'string') {
          req.params = { ...(req.params || {}), url: req.originalUrl.replace(/^\/cors\//, '') };
        }
        return corsProxyMiddleware(req, res, next);
      });

      // Browser-native CORS guard & GitHub REST/Raw installer when running on static hosting without a CORS proxy
      targetApp.post('/api/extensions/install', async (req: any, res: any, next: any) => {
        if (hasCorsTransportAvailable()) {
          return next();
        }
        const rawUrl = String(req.body?.url || '').trim();
        if (!rawUrl) {
          return next();
        }
        const parsedGh = parseGitHubRepoUrl(rawUrl);
        if (!parsedGh) {
          try {
            const u = new URL(rawUrl);
            if (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1') {
              return next();
            }
          } catch {}
          return res.status(422).json({
            error: '当前为纯静态网页直连模式，目标 Git 仓库不支持浏览器 CORS；请配置远程 CORS 代理、安装浏览器扩展桥或使用 GitHub 仓库链接。',
            code: 'CORS_PROXY_REQUIRED',
          });
        }

        try {
          const isGlobal = Boolean(req.body?.global);
          const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : undefined;
          const shouldReplace = req.body?.replace === true;
          const basePath = isGlobal ? constantsMod.PUBLIC_DIRECTORIES.globalExtensions : req.user.directories.extensions;
          const dirName = parsedGh.repo;
          const extPath = path.join(basePath, dirName);

          if (vfs.existsSync(extPath) && !shouldReplace) {
            return res.status(409).send(`Directory already exists at ${extPath}`);
          }
          if (vfs.existsSync(extPath)) {
            vfs.rmSync(extPath, { recursive: true, force: true });
          }
          vfs.mkdirSync(basePath, { recursive: true });

          const result = await installGitHubExtensionViaCorsApi({
            url: rawUrl,
            targetDir: extPath,
            branch,
          });
          await vfs.flush();
          return res.send({
            version: result.version,
            author: result.author,
            display_name: result.display_name,
            extensionPath: extPath,
            folderName: path.basename(extPath),
          });
        } catch (err: any) {
          const status = Number(err?.statusCode) || 502;
          return res.status(status).send(err?.message || 'GitHub extension install failed');
        }
      });

      // Browser-native CORS API handlers for extension version check / update / branches
      targetApp.post('/api/extensions/version', async (req: any, res: any, next: any) => {
        if (hasCorsTransportAvailable()) return next();
        const extName = String(req.body?.extensionName || '').trim();
        if (!extName) return next();
        const basePath = req.body?.global ? constantsMod.PUBLIC_DIRECTORIES.globalExtensions : req.user.directories.extensions;
        const extPath = path.join(basePath, extName);
        if (!vfs.existsSync(extPath)) return res.status(404).send(`Directory does not exist at ${extPath}`);
        const token = typeof req.body?.token === 'string' ? req.body.token : undefined;
        const result = await checkGitHubExtensionVersionViaCorsApi({ extensionPath: extPath, token });
        return res.send(result);
      });

      targetApp.post('/api/extensions/update', async (req: any, res: any, next: any) => {
        if (hasCorsTransportAvailable()) return next();
        const extName = String(req.body?.extensionName || '').trim();
        if (!extName) return next();
        const basePath = req.body?.global ? constantsMod.PUBLIC_DIRECTORIES.globalExtensions : req.user.directories.extensions;
        const extPath = path.join(basePath, extName);
        if (!vfs.existsSync(extPath)) return res.status(404).send(`Directory does not exist at ${extPath}`);
        const meta = readExtensionGitMeta(extPath);
        if (!meta?.parsedRepo) return next();
        try {
          const token = typeof req.body?.token === 'string' ? req.body.token : undefined;
          const force = req.body?.force === true;
          const branch = typeof req.body?.branch === 'string' && req.body.branch.trim()
            ? req.body.branch.trim()
            : (meta.branch || undefined);
          if (!force && meta.commitHash && (!branch || branch === meta.branch)) {
            const ver = await checkGitHubExtensionVersionViaCorsApi({ extensionPath: extPath, token });
            if (ver.isUpToDate && !ver.remoteError) {
              return res.send({
                isUpToDate: true,
                shortCommitHash: (ver.remoteCommitHash || meta.commitHash).slice(0, 7),
                commitHash: ver.remoteCommitHash || meta.commitHash,
                branch: meta.branch,
                version: ver.remoteVersion || ver.localVersion || '',
              });
            }
          }
          const result = await installGitHubExtensionViaCorsApi({
            url: meta.remoteUrl,
            targetDir: extPath,
            branch,
            token,
          });
          await vfs.flush();
          return res.send({
            isUpToDate: result.commitSha === meta.commitHash,
            shortCommitHash: result.commitSha.slice(0, 7),
            commitHash: result.commitSha,
            branch: result.branch,
            version: result.version,
          });
        } catch (err: any) {
          const status = Number(err?.statusCode) || 502;
          return res.status(status).send(err?.message || 'GitHub extension update failed');
        }
      });

      targetApp.post('/api/extensions/branches', async (req: any, res: any, next: any) => {
        if (hasCorsTransportAvailable()) return next();
        const extName = String(req.body?.extensionName || '').trim();
        if (!extName) return next();
        const basePath = req.body?.global ? constantsMod.PUBLIC_DIRECTORIES.globalExtensions : req.user.directories.extensions;
        const extPath = path.join(basePath, extName);
        if (!vfs.existsSync(extPath)) return res.status(404).send(`Directory does not exist at ${extPath}`);
        const meta = readExtensionGitMeta(extPath);
        if (!meta?.parsedRepo) return next();
        try {
          const token = typeof req.body?.token === 'string' ? req.body.token : undefined;
          const branches = await listGitHubExtensionBranchesViaCorsApi({ extensionPath: extPath, token });
          return res.send(branches);
        } catch (err: any) {
          const status = Number(err?.statusCode) || 502;
          return res.status(status).send(err?.message || 'Failed to list GitHub branches');
        }
      });

      privateEndpointsMod.setupPrivateEndpoints(targetApp);
    },
  });
  app.set('etag', false);
  const pluginReports = await loadBrowserServerPlugins(app as any, cliArgs.serverPluginsPath);
  app.get('/api/pureluker/plugins', (_req: any, res: any) => {
    res.json({ plugins: pluginReports });
  });
  app.post('/api/pureluker/engine-slot/prepare-switch', async (req: any, res: any) => {
    try {
      const to = req.body?.to;
      const result = prepareEngineSlotSwitch(vfs, 'luker', to, {
        configPath: cliArgs.configPath,
      });
      await vfs.flush();
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });
  app.get('/api/pureluker/multi-user-config', (_req: any, res: any) => {
    res.json({
      ...readMultiUserConfig(vfs, cliArgs.configPath),
      activeRuntimeEnabled: Boolean(cliArgs.enableUserAccounts),
      safeModeActive,
      hasSafeModeBackup: hasSafeModeBackup(vfs),
      vaultStatus: vfs.getVaultStatus(),
    });
  });
  app.post('/api/pureluker/multi-user-config', async (req: any, res: any) => {
    const updated = writeMultiUserConfig(
      vfs,
      {
        enableUserAccounts: typeof req.body?.enableUserAccounts === 'boolean' ? req.body.enableUserAccounts : undefined,
        enableDiscreetLogin: typeof req.body?.enableDiscreetLogin === 'boolean' ? req.body.enableDiscreetLogin : undefined,
      },
      cliArgs.configPath,
    );
    await vfs.flush();
    res.json({ ...updated, requiresReload: true });
  });
  app.post('/api/pureluker/safe-mode/restore', async (_req: any, res: any) => {
    const restored = restoreSafeModeBackup(vfs, defaultSettingsPath);
    await vfs.flush();
    res.json({ restored, requiresReload: restored });
  });
  apply404Middleware();

  await vfs.flush();

  const bridge = createExpressBridge(app as any);
  return {
    handleRequest: bridge.handleRequest,
    vfs,
    flush: () => vfs.flush(),
    targetId: 'luker',
  };
}

export const bootBackend = bootLukerBackend;
