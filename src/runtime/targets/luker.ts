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

import { initConfig } from '../../../.upstream/src/config-init.js';
import {
  setGlobalExtensionsDirectory,
  setServerPluginsDirectory,
  setBackupsDirectory,
} from '../../../.upstream/src/constants.js';

export interface BootedBackend {
  handleRequest: (req: Request) => Promise<Response>;
  vfs: typeof vfs;
  flush: () => Promise<void>;
  targetId: 'luker' | 'sillytavern';
}

export async function bootLukerBackend(opts: {
  dbName: string;
  overlayFiles: Record<string, string>;
}): Promise<BootedBackend> {
  const decodedOverlay: Record<string, Uint8Array> = {};
  for (const [p, b64] of Object.entries(opts.overlayFiles)) {
    decodedOverlay[p] = Buffer.from(b64, 'base64');
  }
  vfs.mountReadOnlyFiles(decodedOverlay);
  await vfs.hydrate(opts.dbName);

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
    globalExtensionsPath: '/app/public/scripts/extensions/third-party',
    serverPluginsPath: '/app/plugins',
    backupsPath: '/app/backups',
    whitelistMode: false,
    basicAuthMode: false,
    enableUserAccounts: false,
    disableCsrf: true,
    disableCsrfProtection: true,
  };
  (globalThis as any).COMMAND_LINE_ARGS = cliArgs;

  setGlobalExtensionsDirectory(cliArgs.globalExtensionsPath);
  setServerPluginsDirectory(cliArgs.serverPluginsPath);
  setBackupsDirectory(cliArgs.backupsPath);

  initConfig(cliArgs.configPath);

  const usersMod = await import('../../../.upstream/src/users.js');
  const storageMod = await import('../../../.upstream/src/storage/index.js');
  const createAppMod = await import('../../../.upstream/src/server/create-app.js');

  await usersMod.initUserStorage(dataRoot);
  usersMod.ensurePublicDirectoriesExist();
  await storageMod.initStorage({
    directoriesByHandle: (handle: string) => usersMod.getUserDirectories(handle),
  } as any);
  usersMod.getUserDirectories('default-user');

  const { app, apply404Middleware } = await createAppMod.createServerApp({
    cliArgs: cliArgs as any,
    dataRoot,
    configureLanListener: false,
    mountPrivateEndpoints: true,
  });
  app.set('etag', false);
  const pluginReports = await loadBrowserServerPlugins(app as any, cliArgs.serverPluginsPath);
  app.get('/api/pureluker/plugins', (_req: any, res: any) => {
    res.json({ plugins: pluginReports });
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
