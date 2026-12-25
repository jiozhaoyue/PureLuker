import type { StorageAdapter } from './store.js';

export interface ExtensionManifest {
  display_name: string;
  js: string;
  css?: string;
  version?: string;
  author?: string;
  homePage?: string;
  [key: string]: unknown;
}

export interface InstalledExtensionRecord {
  id: string;
  folder: string;
  repoUrl: string;
  ref: string;
  manifest: ExtensionManifest;
  files: string[];
  installedAt: string;
  source: 'jsdelivr' | 'raw-github' | 'gitlab' | 'direct';
}

export function parseGitHubRepoUrl(url: string): { owner: string; repo: string; ref?: string } | null {
  const m = String(url || '')
    .trim()
    .match(/^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/tree\/([^/?#]+))?(?:\/)?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2], ref: m[3] };
}

export function assertSafeExtensionFile(relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    throw new Error(`Unsafe extension file path: ${relPath}`);
  }
  return clean;
}

export function validateExtensionManifest(raw: unknown): ExtensionManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid extension manifest.json: expected JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.display_name !== 'string' || !obj.display_name.trim()) {
    throw new Error('Extension manifest.json missing display_name');
  }
  if (typeof obj.js !== 'string' || !obj.js.trim()) {
    throw new Error('Extension manifest.json missing js entry');
  }
  assertSafeExtensionFile(obj.js);
  if (typeof obj.css === 'string' && obj.css.trim()) {
    assertSafeExtensionFile(obj.css);
  }
  return obj as ExtensionManifest;
}

/**
 * Installs a public GitHub third-party frontend extension directly from the browser
 * using jsDelivr CDN (primary, zero GitHub REST rate-limit, CORS-enabled) with
 * automatic fallback to raw.githubusercontent.com, persisting files into `vfs`
 * under `scripts/extensions/third-party/<folder>/...`.
 */
const BINARY_EXT_RE = /\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|eot|wasm|mp3|ogg|wav|mp4|webm|zip)$/i;

const MIME_MAP: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function inferExtensionMime(relPath: string): string {
  const m = relPath.toLowerCase().match(/(\.[a-z0-9]+)$/);
  return (m && MIME_MAP[m[1]]) || 'application/octet-stream';
}

export async function installGitHubExtension(
  storage: StorageAdapter,
  repoUrl: string,
  options: { ref?: string; fetchImpl?: typeof fetch } = {},
): Promise<InstalledExtensionRecord> {
  const parsed = parseGitHubRepoUrl(repoUrl);
  if (!parsed) {
    throw new Error(`Unsupported GitHub repository URL: ${repoUrl}`);
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const ref = options.ref || parsed.ref || 'main';
  const folder = parsed.repo.replace(/[^a-zA-Z0-9._-]+/g, '-');
  const vfsPrefix = `scripts/extensions/third-party/${folder}`;

  let filePaths: string[] = [];
  let source: InstalledExtensionRecord['source'] = 'jsdelivr';

  // 1. Primary: jsDelivr flat file catalog (CORS-enabled, zero GitHub API quota)
  const jsdCatalogUrl = `https://data.jsdelivr.com/v1/package/gh/${parsed.owner}/${parsed.repo}@${encodeURIComponent(ref)}/flat`;
  try {
    const catalogRes = await fetchImpl(jsdCatalogUrl);
    if (catalogRes.ok) {
      const data = (await catalogRes.json()) as { files?: Array<{ name?: string }> };
      filePaths = (data.files ?? [])
        .map((f) => String(f.name || '').replace(/^\/+/, ''))
        .filter((p) => p && !p.startsWith('.') && !p.endsWith('.map'));
    }
  } catch {
    // fallback to raw.githubusercontent.com
  }

  // 2. Fallback: raw.githubusercontent.com manifest + declared assets
  if (filePaths.length === 0) {
    source = 'raw-github';
    const rawBase = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(ref)}`;
    const mfRes = await fetchImpl(`${rawBase}/manifest.json`);
    if (!mfRes.ok) {
      throw new Error(`Failed to fetch manifest.json from jsDelivr and raw.githubusercontent.com (${mfRes.status})`);
    }
    const manifest = validateExtensionManifest(await mfRes.json());
    const needed = new Set<string>(['manifest.json', manifest.js]);
    if (manifest.css) needed.add(manifest.css);
    filePaths = Array.from(needed);
  }

  const downloadFile = async (rel: string): Promise<{ data: string | Uint8Array; binary: boolean }> => {
    const safeRel = assertSafeExtensionFile(rel);
    const isBinary = BINARY_EXT_RE.test(safeRel);
    const urls = [
      `https://cdn.jsdelivr.net/gh/${parsed.owner}/${parsed.repo}@${encodeURIComponent(ref)}/${safeRel}`,
      `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(ref)}/${safeRel}`,
    ];
    let lastStatus = 0;
    for (const u of urls) {
      const r = await fetchImpl(u);
      if (r.ok) {
        if (isBinary) {
          return { data: new Uint8Array(await r.arrayBuffer()), binary: true };
        }
        return { data: await r.text(), binary: false };
      }
      lastStatus = r.status;
    }
    throw new Error(`Failed to download extension file ${safeRel} (HTTP ${lastStatus})`);
  };

  if (!filePaths.includes('manifest.json')) {
    throw new Error('Repository does not contain a root manifest.json');
  }
  const manifestRes = await downloadFile('manifest.json');
  const manifestText = typeof manifestRes.data === 'string'
    ? manifestRes.data
    : new TextDecoder().decode(manifestRes.data);
  const manifest = validateExtensionManifest(JSON.parse(manifestText));

  const savedFiles: string[] = [];
  for (const rel of filePaths) {
    const safeRel = assertSafeExtensionFile(rel);
    const contentType = inferExtensionMime(safeRel);
    const fileRes = safeRel === 'manifest.json'
      ? { data: manifestText, binary: false }
      : await downloadFile(safeRel);
    await storage.set('vfs', `${vfsPrefix}/${safeRel}`, {
      path: `${vfsPrefix}/${safeRel}`,
      content: fileRes.data,
      contentType,
      binary: fileRes.binary,
      updatedAt: Date.now(),
    });
    savedFiles.push(safeRel);
  }

  const record: InstalledExtensionRecord = {
    id: `github:${parsed.owner.toLowerCase()}/${parsed.repo.toLowerCase()}`,
    folder,
    repoUrl,
    ref,
    manifest,
    files: savedFiles,
    installedAt: new Date().toISOString(),
    source,
  };
  await storage.set('kv', `ext_registry:${folder}`, record);
  return record;
}

export async function listInstalledExtensions(storage: StorageAdapter): Promise<InstalledExtensionRecord[]> {
  const entries = await storage.list<InstalledExtensionRecord>('kv');
  return entries
    .filter((e) => e.key.startsWith('ext_registry:') && e.value && typeof e.value === 'object')
    .map((e) => e.value);
}

export async function uninstallExtension(storage: StorageAdapter, folderRaw: string): Promise<boolean> {
  const folder = String(folderRaw || '').replace(/^third-party\//, '').replace(/[^a-zA-Z0-9._-]+/g, '-');
  if (!folder) return false;
  const record = await storage.get<InstalledExtensionRecord>('kv', `ext_registry:${folder}`);
  const prefix = `scripts/extensions/third-party/${folder}/`;
  const vfsKeys = await storage.keys('vfs');
  for (const k of vfsKeys) {
    if (k.startsWith(prefix)) await storage.delete('vfs', k);
  }
  await storage.delete('kv', `ext_registry:${folder}`);
  return Boolean(record);
}
