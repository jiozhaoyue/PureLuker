import { Buffer } from 'node:buffer';
import { vfs } from '../vfs/index.js';
import * as path from './path.js';

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
}

export function parseGitHubRepoUrl(rawUrl: string): ParsedGitHubRepo | null {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.hostname.toLowerCase() !== 'github.com') return null;
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (!owner || !repo || /[^a-zA-Z0-9_.-]/.test(owner) || /[^a-zA-Z0-9_.-]/.test(repo)) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
}

function getCorsFetch(): (url: string, init?: RequestInit) => Promise<Response> {
  const g = globalThis as Record<string, any>;
  if (typeof g.__PURELUKER_OUTBOUND_FETCH__ === 'function') {
    return g.__PURELUKER_OUTBOUND_FETCH__;
  }
  return globalThis.fetch.bind(globalThis);
}

/**
 * Installs a GitHub repository into VFS using CORS-enabled GitHub REST + raw.githubusercontent.com
 * endpoints so browser static deployments (GitHub Pages, root HTTP) never hit github.com Smart HTTP CORS blocks.
 */
export async function installGitHubExtensionViaCorsApi(opts: {
  url: string;
  targetDir: string;
  branch?: string;
  token?: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  fsImpl?: Pick<typeof vfs, 'mkdirSync' | 'writeFileSync' | 'readFileSync'>;
}): Promise<{
  version: string;
  author: string;
  display_name: string;
  branch: string;
  commitSha: string;
  fileCount: number;
}> {
  const parsed = parseGitHubRepoUrl(opts.url);
  if (!parsed) {
    throw Object.assign(new Error('Not a valid GitHub repository URL'), { statusCode: 400 });
  }
  const fetchFn = opts.fetchImpl || getCorsFetch();
  const fsImpl = opts.fsImpl || vfs;
  const headers = buildGitHubApiHeaders(opts.token);

  const repoMetaRes = await fetchFn(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, { headers });
  if (!repoMetaRes.ok) {
    throw Object.assign(
      new Error(`GitHub API returned HTTP ${repoMetaRes.status} for ${parsed.owner}/${parsed.repo}`),
      { statusCode: repoMetaRes.status === 404 ? 404 : 502 },
    );
  }
  const repoMeta = (await repoMetaRes.json()) as { default_branch?: string };
  const resolvedBranch = (opts.branch && opts.branch.trim()) || repoMeta.default_branch || 'main';

  const branchRes = await fetchFn(
    `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/branches/${encodeURIComponent(resolvedBranch)}`,
    { headers },
  );
  if (!branchRes.ok) {
    throw Object.assign(
      new Error(`Branch "${resolvedBranch}" not found (HTTP ${branchRes.status})`),
      { statusCode: branchRes.status === 404 ? 422 : 502 },
    );
  }
  const branchInfo = (await branchRes.json()) as { commit?: { sha?: string } };
  const commitSha = branchInfo.commit?.sha;
  if (!commitSha) {
    throw Object.assign(new Error('Failed to resolve GitHub branch commit SHA'), { statusCode: 502 });
  }

  const treeRes = await fetchFn(
    `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/trees/${commitSha}?recursive=1`,
    { headers },
  );
  if (!treeRes.ok) {
    throw Object.assign(new Error(`Failed to fetch repository tree (HTTP ${treeRes.status})`), { statusCode: 502 });
  }
  const treeJson = (await treeRes.json()) as { tree?: Array<{ path: string; type: string; size?: number }> };
  const SKIP_PREFIXES = ['.git/', '.github/', '.trellis/', 'node_modules/', 'test/', 'tests/', '__tests__/', 'tooling/', 'fixtures/'];
  const blobs = (treeJson.tree || []).filter(
    (entry) =>
      entry.type === 'blob' &&
      entry.path &&
      !SKIP_PREFIXES.some((p) => entry.path.startsWith(p)) &&
      !entry.path.includes('..') &&
      (entry.size ?? 0) <= 15 * 1024 * 1024,
  );

  const hasManifest = blobs.some((b) => b.path === 'manifest.json');
  if (!hasManifest) {
    throw Object.assign(new Error('Repository does not contain a root manifest.json'), { statusCode: 422 });
  }

  fsImpl.mkdirSync(opts.targetDir, { recursive: true });
  const CONCURRENCY = 12;
  let idx = 0;
  const rawBase = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${commitSha}`;
  const makeTimeoutSignal = () =>
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(20_000)
      : undefined;

  const workers = Array.from({ length: Math.min(CONCURRENCY, blobs.length) }, async () => {
    while (idx < blobs.length) {
      const current = blobs[idx++];
      const encodedRel = current.path.split('/').map(encodeURIComponent).join('/');
      const res = await fetchFn(`${rawBase}/${encodedRel}`, { signal: makeTimeoutSignal() });
      if (!res.ok) {
        throw Object.assign(new Error(`Failed to download ${current.path} (HTTP ${res.status})`), { statusCode: 502 });
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const dst = path.join(opts.targetDir, current.path);
      fsImpl.mkdirSync(path.dirname(dst), { recursive: true });
      fsImpl.writeFileSync(dst, Buffer.from(bytes));
    }
  });
  await Promise.all(workers);

  const manifestRaw = fsImpl.readFileSync(path.join(opts.targetDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw Object.assign(new Error('manifest.json is not a valid JSON object'), { statusCode: 422 });
  }

  // Write minimal .git metadata so upstream getVersion / hasExtensionGitRepo identifies remote & commit cleanly.
  const gitDir = path.join(opts.targetDir, '.git');
  fsImpl.mkdirSync(path.join(gitDir, 'refs', 'heads'), { recursive: true });
  fsImpl.writeFileSync(path.join(gitDir, 'HEAD'), `ref: refs/heads/${resolvedBranch}\n`);
  fsImpl.writeFileSync(path.join(gitDir, `refs/heads/${resolvedBranch}`), `${commitSha}\n`);
  fsImpl.writeFileSync(
    path.join(gitDir, 'config'),
    `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/${parsed.owner}/${parsed.repo}.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
  );

  return {
    version: String(manifest.version || ''),
    author: String(manifest.author || ''),
    display_name: String(manifest.display_name || parsed.repo),
    branch: resolvedBranch,
    commitSha,
    fileCount: blobs.length,
  };
}

export function getStoredGitHubToken(): string {
  const g = globalThis as Record<string, any>;
  if (typeof g.__PURELUKER_GITHUB_TOKEN__ === 'string' && g.__PURELUKER_GITHUB_TOKEN__.trim()) {
    return g.__PURELUKER_GITHUB_TOKEN__.trim();
  }
  try {
    const t = globalThis.localStorage?.getItem?.('pl_github_token');
    return typeof t === 'string' ? t.trim() : '';
  } catch {
    return '';
  }
}

export function buildGitHubApiHeaders(explicitToken?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  const token = (explicitToken && explicitToken.trim()) || getStoredGitHubToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export interface LocalExtensionGitMeta {
  remoteUrl: string;
  branch: string;
  commitHash: string;
  parsedRepo: ParsedGitHubRepo | null;
}

export function readExtensionGitMeta(
  extensionPath: string,
  fsImpl: Pick<typeof vfs, 'existsSync' | 'readFileSync'> = vfs,
): LocalExtensionGitMeta | null {
  const gitDir = path.join(extensionPath, '.git');
  if (!fsImpl.existsSync(gitDir)) return null;
  let remoteUrl = '';
  try {
    const cfg = String(fsImpl.readFileSync(path.join(gitDir, 'config'), 'utf8'));
    const m = cfg.match(/url\s*=\s*(.+)/);
    if (m) remoteUrl = m[1].trim();
  } catch {}
  let branch = '';
  let commitHash = '';
  try {
    const head = String(fsImpl.readFileSync(path.join(gitDir, 'HEAD'), 'utf8')).trim();
    const refMatch = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    if (refMatch) {
      branch = refMatch[1].trim();
      const refPath = path.join(gitDir, 'refs', 'heads', branch);
      if (fsImpl.existsSync(refPath)) {
        commitHash = String(fsImpl.readFileSync(refPath, 'utf8')).trim();
      }
    } else if (/^[0-9a-f]{7,40}$/i.test(head)) {
      commitHash = head;
    }
  } catch {}
  return {
    remoteUrl,
    branch,
    commitHash,
    parsedRepo: parseGitHubRepoUrl(remoteUrl),
  };
}

export async function checkGitHubExtensionVersionViaCorsApi(opts: {
  extensionPath: string;
  token?: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  fsImpl?: Pick<typeof vfs, 'existsSync' | 'readFileSync'>;
}): Promise<{
  isGitRepo: boolean;
  currentBranchName: string;
  currentCommitHash: string;
  isUpToDate: boolean;
  remoteUrl: string;
  remoteCommitHash: string;
  localVersion?: string;
  remoteVersion?: string;
  fallbackReason?: string;
  remoteError?: string;
}> {
  const fsImpl = opts.fsImpl || vfs;
  const fetchFn = opts.fetchImpl || getCorsFetch();
  const meta = readExtensionGitMeta(opts.extensionPath, fsImpl);
  if (!meta) {
    return {
      isGitRepo: false,
      currentBranchName: '',
      currentCommitHash: '',
      isUpToDate: true,
      remoteUrl: '',
      remoteCommitHash: '',
    };
  }
  if (!meta.parsedRepo || !meta.branch) {
    return {
      isGitRepo: true,
      currentBranchName: meta.branch,
      currentCommitHash: meta.commitHash,
      isUpToDate: true,
      remoteUrl: meta.remoteUrl,
      remoteCommitHash: '',
    };
  }

  const { owner, repo } = meta.parsedRepo;
  const headers = buildGitHubApiHeaders(opts.token);
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/branches/${encodeURIComponent(meta.branch)}`;

  try {
    const res = await fetchFn(apiUrl, { headers });
    if (res.ok) {
      const json = (await res.json()) as { commit?: { sha?: string } };
      const remoteCommitHash = String(json?.commit?.sha || '');
      return {
        isGitRepo: true,
        currentBranchName: meta.branch,
        currentCommitHash: meta.commitHash,
        isUpToDate: !remoteCommitHash || remoteCommitHash === meta.commitHash,
        remoteUrl: meta.remoteUrl,
        remoteCommitHash,
      };
    }

    // Fallback to raw.githubusercontent.com manifest.json comparison on GitHub API 403/429 rate limit
    if (res.status === 403 || res.status === 429) {
      let localVersion = '';
      try {
        const lm = JSON.parse(String(fsImpl.readFileSync(path.join(opts.extensionPath, 'manifest.json'), 'utf8')));
        localVersion = String(lm?.version || '');
      } catch {}
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(meta.branch)}/manifest.json`;
      const rawRes = await fetchFn(rawUrl);
      if (rawRes.ok) {
        const rm = (await rawRes.json()) as { version?: string };
        const remoteVersion = String(rm?.version || '');
        const hasDiff = Boolean(localVersion && remoteVersion && localVersion !== remoteVersion);
        return {
          isGitRepo: true,
          currentBranchName: meta.branch,
          currentCommitHash: meta.commitHash,
          isUpToDate: !hasDiff,
          remoteUrl: meta.remoteUrl,
          remoteCommitHash: '',
          localVersion,
          remoteVersion,
          fallbackReason: 'github_api_rate_limited',
        };
      }
      return {
        isGitRepo: true,
        currentBranchName: meta.branch,
        currentCommitHash: meta.commitHash,
        isUpToDate: false,
        remoteUrl: meta.remoteUrl,
        remoteCommitHash: '',
        remoteError: `GitHub API HTTP ${res.status} (rate limited; configure a GitHub Token or CORS proxy)`,
      };
    }

    return {
      isGitRepo: true,
      currentBranchName: meta.branch,
      currentCommitHash: meta.commitHash,
      isUpToDate: false,
      remoteUrl: meta.remoteUrl,
      remoteCommitHash: '',
      remoteError: `GitHub API returned HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      isGitRepo: true,
      currentBranchName: meta.branch,
      currentCommitHash: meta.commitHash,
      isUpToDate: false,
      remoteUrl: meta.remoteUrl,
      remoteCommitHash: '',
      remoteError: String(err?.message || err || 'Network error while checking extension updates'),
    };
  }
}

export async function listGitHubExtensionBranchesViaCorsApi(opts: {
  extensionPath: string;
  token?: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  fsImpl?: Pick<typeof vfs, 'existsSync' | 'readFileSync'>;
}): Promise<string[]> {
  const fsImpl = opts.fsImpl || vfs;
  const fetchFn = opts.fetchImpl || getCorsFetch();
  const meta = readExtensionGitMeta(opts.extensionPath, fsImpl);
  if (!meta?.parsedRepo) return meta?.branch ? [meta.branch] : [];
  const { owner, repo } = meta.parsedRepo;
  const res = await fetchFn(
    `https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`,
    { headers: buildGitHubApiHeaders(opts.token) },
  );
  if (!res.ok) {
    throw Object.assign(
      new Error(`GitHub API returned HTTP ${res.status} while listing branches`),
      { statusCode: res.status === 403 || res.status === 429 ? 429 : 502 },
    );
  }
  const list = (await res.json()) as Array<{ name?: string }>;
  return Array.isArray(list) ? list.map((b) => String(b?.name || '')).filter(Boolean) : [];
}
