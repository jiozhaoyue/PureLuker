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
  const catalogRes = await fetchImpl(jsdCatalogUrl);
  if (catalogRes.ok) {
    const data = (await catalogRes.json()) as { files?: Array<{ name?: string }> };
    filePaths = (data.files ?? [])
      .map((f) => String(f.name || '').replace(/^\/+/, ''))
      .filter((p) => p && !p.startsWith('.') && !p.endsWith('.map'));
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

  const downloadFile = async (rel: string): Promise<string> => {
    const safeRel = assertSafeExtensionFile(rel);
    const urls = [
      `https://cdn.jsdelivr.net/gh/${parsed.owner}/${parsed.repo}@${encodeURIComponent(ref)}/${safeRel}`,
      `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(ref)}/${safeRel}`,
    ];
    let lastStatus = 0;
    for (const u of urls) {
      const r = await fetchImpl(u);
      if (r.ok) return await r.text();
      lastStatus = r.status;
    }
    throw new Error(`Failed to download extension file ${safeRel} (HTTP ${lastStatus})`);
  };

  if (!filePaths.includes('manifest.json')) {
    throw new Error('Repository does not contain a root manifest.json');
  }
  const manifestText = await downloadFile('manifest.json');
  const manifest = validateExtensionManifest(JSON.parse(manifestText));

  const savedFiles: string[] = [];
  for (const rel of filePaths) {
    const safeRel = assertSafeExtensionFile(rel);
    const content = safeRel === 'manifest.json' ? manifestText : await downloadFile(safeRel);
    await storage.set('vfs', `${vfsPrefix}/${safeRel}`, {
      path: `${vfsPrefix}/${safeRel}`,
      content,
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
