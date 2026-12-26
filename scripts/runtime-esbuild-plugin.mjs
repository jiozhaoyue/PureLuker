import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createRuntimeEsbuildPlugin(upstreamDirAbs) {
  const shimsDir = path.join(ROOT, 'src', 'runtime', 'shims');
  const pkgsDir = path.join(shimsDir, 'pkgs');
  const vfsFile = path.join(ROOT, 'src', 'runtime', 'vfs', 'index.ts');

  const nodeExactMap = {
    'fs': vfsFile,
    'path': path.join(shimsDir, 'path.ts'),
    'os': path.join(shimsDir, 'os.ts'),
    'url': path.join(shimsDir, 'url.ts'),
    'util': path.join(shimsDir, 'util.ts'),
    'crypto': path.join(shimsDir, 'crypto.ts'),
    'stream': path.join(shimsDir, 'stream-entry.cjs'),
    'zlib': path.join(shimsDir, 'zlib.ts'),
    'http': path.join(shimsDir, 'http.ts'),
    'https': path.join(shimsDir, 'http.ts'),
    'async_hooks': path.join(shimsDir, 'async-hooks.ts'),
    'process': path.join(shimsDir, 'process.ts'),
  };

  const nodeStubExports = {
    'fs/promises': `import { promises } from ${JSON.stringify(vfsFile)}; export default promises; export const { constants, stat, lstat, readFile, writeFile, appendFile, mkdir, readdir, unlink, rmdir, rm, rename, copyFile, cp, access, chmod, chown, utimes, realpath, readlink, symlink, mkdtemp, open } = promises;`,
    'stream/promises': `import { pipeline, finished } from ${JSON.stringify(path.join(shimsDir, 'stream.ts'))}; export { pipeline, finished }; export default { pipeline, finished };`,
    'string_decoder': `import { StringDecoder } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export { StringDecoder }; export default { StringDecoder };`,
    'querystring': `import { querystring } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export const parse = querystring.parse; export const stringify = querystring.stringify; export const escape = querystring.escape; export const unescape = querystring.unescape; export default querystring;`,
    'assert': `import { assert } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default assert; export { assert };`,
    'net': `import { net } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default net; export const { isIP, isIPv4, isIPv6, Socket, Server, createServer, createConnection } = net;`,
    'tls': `import { tls } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default tls; export const { TLSSocket, connect, createSecureContext } = tls;`,
    'dns': `import { dns } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default dns; export const { setDefaultResultOrder, lookup, promises } = dns;`,
    'dns/promises': `import { dns } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default dns.promises; export const { lookup, resolve4, resolve6 } = dns.promises;`,
    'dgram': `import { dgram } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default dgram; export const { createSocket } = dgram;`,
    'http2': `import { http2 } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default http2; export const { connect, constants } = http2;`,
    'child_process': `import { child_process } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default child_process; export const { spawn, exec, execFile, execSync, spawnSync, fork } = child_process;`,
    'readline': `import { readline } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default readline; export const { createInterface } = readline;`,
    'v8': `import { v8 } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default v8; export const { getHeapStatistics } = v8;`,
    'perf_hooks': `import { perf_hooks } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default perf_hooks; export const { performance } = perf_hooks;`,
    'module': `import { moduleShim } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default moduleShim; export const { createRequire, builtinModules } = moduleShim;`,
    'timers': `import { timers } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default timers; export const { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, promises } = timers;`,
    'timers/promises': `import { timers } from ${JSON.stringify(path.join(shimsDir, 'node-stubs.ts'))}; export default timers.promises; export const { setTimeout } = timers.promises;`,
    'constants': `export default {};`,
    'tty': `export const isatty = () => false; export default { isatty };`,
  };

  const boundariesFile = path.join(pkgsDir, 'browser-boundaries.ts');
  const pkgVirtualModules = {
    'write-file-atomic': `import { writeFileAtomic, writeFileAtomicSync } from ${JSON.stringify(vfsFile)}; export const sync = writeFileAtomicSync; export default writeFileAtomic;`,
    'graceful-fs': `export * from ${JSON.stringify(vfsFile)}; export { default } from ${JSON.stringify(vfsFile)};`,
    'helmet': `import { helmet } from ${JSON.stringify(boundariesFile)}; export default helmet;`,
    'compression': `import { compression } from ${JSON.stringify(boundariesFile)}; export default compression;`,
    'response-time': `import { responseTime } from ${JSON.stringify(boundariesFile)}; export default responseTime;`,
    'host-validation-middleware': `import { hostValidation, isHostAllowed, hostValidationMiddleware } from ${JSON.stringify(boundariesFile)}; export { isHostAllowed, hostValidationMiddleware }; export default hostValidation;`,
    'is-docker': `import { isDocker } from ${JSON.stringify(boundariesFile)}; export default isDocker;`,
    'command-exists': `import { commandExists } from ${JSON.stringify(boundariesFile)}; export default commandExists; export const sync = commandExists.sync;`,
    'open': `import { open } from ${JSON.stringify(boundariesFile)}; export default open;`,
    'chalk': `import { chalk } from ${JSON.stringify(boundariesFile)}; export default chalk;`,
    'rate-limiter-flexible': `import { RateLimiterMemory, RateLimiterRes } from ${JSON.stringify(boundariesFile)}; export { RateLimiterMemory, RateLimiterRes }; export default { RateLimiterMemory, RateLimiterRes };`,
    'proxy-agent': `import { ProxyAgent, proxies } from ${JSON.stringify(boundariesFile)}; export { ProxyAgent, proxies }; export default { ProxyAgent, proxies };`,
    'agent-base': `import { Agent } from ${JSON.stringify(boundariesFile)}; export { Agent }; export default { Agent };`,
    'ws': `import { WebSocketServer, WebSocket } from ${JSON.stringify(boundariesFile)}; export { WebSocketServer, WebSocket }; export default WebSocket;`,
    'simple-git': `import { simpleGit, CheckRepoActions } from ${JSON.stringify(boundariesFile)}; export { simpleGit, CheckRepoActions }; export default simpleGit;`,
    'tiktoken': `import { get_encoding, encoding_for_model } from ${JSON.stringify(boundariesFile)}; export { get_encoding, encoding_for_model }; export default { get_encoding, encoding_for_model };`,
    'form-data': `export default globalThis.FormData;`,
  };

  const unavailablePkgs = new Set([
    'better-sqlite3', 'mysql2', 'mysql2/promise', 'pg', 'sillytavern-transformers',
    'webpack', 'rollup', '@rollup/wasm-node', 'terser', '@npmcli/arborist',
    '@agnai/web-tokenizers', '@agnai/sentencepiece-js', 'just-bash', 'electron',
    'google-translate-api-x', 'bing-translate-api', 'vectra', 'cheerio',
    '@aws-sdk/client-s3', '@zeldafan0225/ai_horde', 'wavefile', 'handlebars',
  ]);

  const pkgExactMap = {
    'node-fetch': path.join(pkgsDir, 'node-fetch.ts'),
    'multer': path.join(pkgsDir, 'multer.ts'),
    'node-persist': path.join(pkgsDir, 'node-persist.ts'),
    'body-parser': path.join(pkgsDir, 'body-parser.ts'),
  };

  const canonicalMimeDb = path.join(upstreamDirAbs, 'node_modules', 'mime-db', 'index.js');

  return {
    name: 'pureluker-node-runtime',
    setup(build) {
      build.onResolve({ filter: /^mime-db$/ }, () => ({ path: canonicalMimeDb }));

      build.onResolve({ filter: /server-directory\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: 'virtual:server-directory', namespace: 'pl-virtual' };
        }
      });
      build.onResolve({ filter: /(?:^|\/)tiktoken-adapter\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(pkgsDir, 'tiktoken-adapter.ts') };
        }
      });
      build.onResolve({ filter: /(?:^|\/)jimp\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(pkgsDir, 'jimp.ts') };
        }
      });
      build.onResolve({ filter: /middleware\/webpack-serve\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: 'virtual:webpack-serve', namespace: 'pl-virtual' };
        }
      });
      build.onResolve({ filter: /middleware\/whitelist\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: 'virtual:whitelist', namespace: 'pl-virtual' };
        }
      });
      build.onResolve({ filter: /(?:^|\/)lan-listener\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(shimsDir, 'lan-listener.ts') };
        }
      });
      build.onResolve({ filter: /(?:^|\/)fetch-patch\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(shimsDir, 'fetch-patch.ts') };
        }
      });
      build.onResolve({ filter: /(?:^|\/)update-settings\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(shimsDir, 'update-settings.ts') };
        }
      });
      build.onResolve({ filter: /(?:^|\/)updater\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: path.join(shimsDir, 'updater.ts') };
        }
      });
      build.onResolve({ filter: /engines\/(sqlite|mysql|postgres)-engine\.js$/ }, (args) => {
        if (args.importer.startsWith(upstreamDirAbs)) {
          return { path: 'virtual:unavailable-db', namespace: 'pl-virtual' };
        }
      });

      build.onResolve({ filter: /^(?:node:)?(fs|fs\/promises|path|os|url|util|crypto|stream|stream\/promises|zlib|http|https|http2|async_hooks|process|string_decoder|querystring|assert|net|tls|dns|dns\/promises|dgram|child_process|readline|v8|perf_hooks|module|timers|timers\/promises|constants|tty|buffer|events)$/ }, (args) => {
        const clean = args.path.replace(/^node:/, '');
        if (clean === 'buffer') return { path: path.join(ROOT, 'node_modules', 'buffer', 'index.js') };
        if (clean === 'events') return { path: path.join(ROOT, 'node_modules', 'events', 'events.js') };
        if (nodeExactMap[clean]) return { path: nodeExactMap[clean] };
        if (nodeStubExports[clean]) return { path: `node-stub:${clean}`, namespace: 'pl-virtual' };
      });

      build.onResolve({ filter: /^(?:node-fetch|multer|node-persist|body-parser|write-file-atomic|graceful-fs|helmet|compression|response-time|host-validation-middleware|is-docker|command-exists|open|chalk|rate-limiter-flexible|proxy-agent|agent-base|ws|simple-git|tiktoken|form-data)$/ }, (args) => {
        if (pkgExactMap[args.path]) return { path: pkgExactMap[args.path] };
        if (pkgVirtualModules[args.path]) return { path: `pkg-virtual:${args.path}`, namespace: 'pl-virtual' };
      });

      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (unavailablePkgs.has(args.path) || args.path.startsWith('@jimp/') || args.path.startsWith('@aws-sdk/')) {
          return { path: `unavailable:${args.path}`, namespace: 'pl-virtual' };
        }
      });

      build.onLoad({ filter: /.*/, namespace: 'pl-virtual' }, (args) => {
        if (args.path === 'virtual:server-directory') {
          return { contents: `export const serverDirectory = '/app'; export default { serverDirectory };`, resolveDir: ROOT };
        }
        if (args.path === 'virtual:webpack-serve') {
          return { contents: `import { getWebpackServeMiddleware } from ${JSON.stringify(boundariesFile)}; export default getWebpackServeMiddleware;`, resolveDir: ROOT };
        }
        if (args.path === 'virtual:whitelist') {
          return { contents: `export default function getWhitelistMiddleware() { return (_req, _res, next) => next(); }`, resolveDir: ROOT };
        }
        if (args.path === 'virtual:unavailable-db') {
          return {
            contents: `export class SqliteEngine {} export class MysqlEngine {} export class PostgresEngine {} export class PgEngine {} export function assertValidSqliteFile() { throw new Error('SQLite unavailable in browser'); } export function rewriteSqliteHandle() { throw new Error('SQLite unavailable in browser'); } export default {};`,
            resolveDir: ROOT,
          };
        }
        if (args.path.startsWith('node-stub:')) {
          const key = args.path.slice('node-stub:'.length);
          return { contents: nodeStubExports[key], resolveDir: ROOT };
        }
        if (args.path.startsWith('pkg-virtual:')) {
          const key = args.path.slice('pkg-virtual:'.length);
          return { contents: pkgVirtualModules[key], resolveDir: ROOT };
        }
        if (args.path.startsWith('unavailable:')) {
          const name = args.path.slice('unavailable:'.length);
          return {
            contents: `import { unavailableStub } from ${JSON.stringify(boundariesFile)}; const s = unavailableStub(${JSON.stringify(name)}); export default s; export const S3Client = s; export const PutObjectCommand = s; export const GetObjectCommand = s; export const DeleteObjectCommand = s; export const ListObjectsV2Command = s; export const HeadObjectCommand = s; export const HeadBucketCommand = s; export const Bash = s; export const InMemoryFs = s; export const ResizeStrategy = { NEAREST_NEIGHBOR: 'nearestNeighbor', BILINEAR: 'bilinearInterpolation', BICUBIC: 'bicubicInterpolation', HERMITE: 'hermiteInterpolation', BEZIER: 'bezierInterpolation' }; export const AIHorde = s; export const ModelGenerationInputStableSamplers = {}; export const ModelInterrogationFormTypes = {}; export const HordeAsyncRequestStates = {}; export const WaveFile = s; export const LocalIndex = s; export const translate = s; export const Translator = s; export const speak = s; export const languages = {}; export const Tokenizer = s; export const SentencePieceProcessor = s; export const pipeline = s; export const env = { backends: { onnx: { wasm: {} } }, cacheDir: '/tmp', allowRemoteModels: false, allowLocalModels: false }; export const RawImage = s; export const load = s;`,
            resolveDir: ROOT,
          };
        }
      });
    },
  };
}
