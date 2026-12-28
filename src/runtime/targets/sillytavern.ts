import { Buffer } from 'buffer';
import { vfs } from '../vfs/index.js';
import { createExpressBridge } from '../bridge/express-bridge.js';
import { loadBrowserServerPlugins } from '../plugins/browser-plugin-loader.js';

if (!(globalThis as any).global) (globalThis as any).global = globalThis;
if (typeof (globalThis as any).setImmediate !== 'function') {
  (globalThis as any).setImmediate = (fn: (...args: any[]) => void, ...args: any[]) => setTimeout(fn, 0, ...args);
}
if (typeof (globalThis as any).clearImmediate !== 'function') {
  (globalThis as any).clearImmediate = (id: any) => clearTimeout(id);
}

import { initConfig } from '../../../.upstream-sillytavern/src/config-init.js';
import type { BootedBackend } from './luker.js';
import { readMultiUserConfig, writeMultiUserConfig, applySafeModeIfRequested, restoreSafeModeBackup, hasSafeModeBackup } from './runtime-config-helpers.js';
import { prepareEngineSlotSwitch } from './engine-slots.js';

export async function bootSillyTavernBackend(opts: {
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
    whitelistMode: false,
    basicAuthMode: false,
    enableUserAccounts: readMultiUserConfig(vfs, '/app/config.yaml').enableUserAccounts,
    disableCsrf: true,
    enableCorsProxy: true,
    requestProxyEnabled: false,
  };
  (globalThis as any).COMMAND_LINE_ARGS = cliArgs;

  initConfig(cliArgs.configPath);

  const expressMod = await import('express');
  const express = (expressMod as any).default || expressMod;
  const bodyParserMod = await import('body-parser');
  const bodyParser = (bodyParserMod as any).default || bodyParserMod;
  const cookieSessionMod = await import('cookie-session');
  const cookieSession = (cookieSessionMod as any).default || cookieSessionMod;

  const usersMod = await import('../../../.upstream-sillytavern/src/users.js');
  const usersPublicMod = await import('../../../.upstream-sillytavern/src/endpoints/users-public.js');
  const startupMod = await import('../../../.upstream-sillytavern/src/server-startup.js');
  const multerPatchMod = await import('../../../.upstream-sillytavern/src/middleware/multerMonkeyPatch.js');
  const routeErrorsMod = await import('../../../.upstream-sillytavern/src/middleware/routeErrors.js');
  const utilMod = await import('../../../.upstream-sillytavern/src/util.js');
  const settingsMod = await import('../../../.upstream-sillytavern/src/endpoints/settings.js');
  const contentManagerMod = await import('../../../.upstream-sillytavern/src/endpoints/content-manager.js');
  const { UPLOADS_DIRECTORY } = await import('../../../.upstream-sillytavern/src/constants.js');
  const path = await import('../shims/path.js');

  await usersMod.initUserStorage(dataRoot);
  usersMod.ensurePublicDirectoriesExist();
  usersMod.getUserDirectories('default-user');
  const directories = await usersMod.getUserDirectoriesList();
  await contentManagerMod.checkForNewContent(directories);
  const defaultSettingsPath = '/app/data/default-user/settings.json';
  if (!vfs.existsSync(defaultSettingsPath)) {
    const seedPath = vfs.existsSync('/app/default/content/settings.json') ? '/app/default/content/settings.json' : null;
    vfs.writeFileSync(defaultSettingsPath, seedPath ? vfs.readFileSync(seedPath) : '{}');
  }
  const safeModeActive = applySafeModeIfRequested(vfs, defaultSettingsPath);
  const qrDir = '/app/data/default-user/QuickReplies';
  if (!vfs.existsSync(qrDir)) vfs.mkdirSync(qrDir, { recursive: true });
  const qrFiles = (vfs.readdirSync(qrDir) as string[]).filter((f) => f.endsWith('.json'));
  if (qrFiles.length === 0) {
    vfs.writeFileSync(
      `${qrDir}/Default.json`,
      JSON.stringify({
        version: 2,
        name: 'Default',
        disableSend: false,
        placeBeforeInput: false,
        injectInput: false,
        color: 'transparent',
        onlyBorderColor: false,
        qrList: [],
        idIndex: 0,
      }, null, 4),
    );
  }

  routeErrorsMod.forwardRouteRejections();
  const app = express();
  app.set('etag', false);
  app.use(bodyParser.json({ limit: '500mb' }));
  app.use(bodyParser.urlencoded({ extended: true, limit: '500mb' }));
  app.use(cookieSession({
    name: usersMod.getCookieSessionName(),
    sameSite: 'lax',
    httpOnly: true,
    maxAge: usersMod.getSessionCookieAge(),
    secret: usersMod.getCookieSecret(dataRoot),
  }));
  app.use(usersMod.setUserDataMiddleware);

  app.get('/csrf-token', (_req: any, res: any) => {
    res.json({ token: 'disabled' });
  });
  app.use('/api/users', usersPublicMod.router);
  app.use(usersMod.requireLoginMiddleware);
  app.post('/api/ping', (req: any, res: any) => {
    if (req.query?.extend && req.session) req.session.touch = Date.now();
    res.sendStatus(204);
  });

  const uploadsPath = path.join(dataRoot, UPLOADS_DIRECTORY);
  app.use(multerPatchMod.getUploadMiddleware(uploadsPath));
  app.use(multerPatchMod.default);
  app.use(multerPatchMod.removeUploadWhenDone);

  app.get('/version', async (_req: any, res: any) => {
    const data = await utilMod.getVersion();
    res.send(data);
  });

  startupMod.redirectDeprecatedEndpoints(app);
  startupMod.setupPrivateEndpoints(app);
  const pluginReports = await loadBrowserServerPlugins(app as any, '/app/plugins');
  app.get('/api/pureluker/plugins', (_req: any, res: any) => {
    res.json({ plugins: pluginReports });
  });
  app.post('/api/pureluker/engine-slot/prepare-switch', async (req: any, res: any) => {
    try {
      const to = req.body?.to;
      const result = prepareEngineSlotSwitch(vfs, 'sillytavern', to, {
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
  app.use(routeErrorsMod.routeErrorMiddleware);

  await settingsMod.init();
  await vfs.flush();

  const bridge = createExpressBridge(app as any);
  return {
    handleRequest: bridge.handleRequest,
    vfs,
    flush: () => vfs.flush(),
    targetId: 'sillytavern',
  };
}

export const bootBackend = bootSillyTavernBackend;
