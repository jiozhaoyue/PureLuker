import rawFetch from 'node-fetch';
import {
  getUpdateRing,
  normalizeUpdateRing,
  detectDefaultBrowserUpdateRing,
  type UpdateRing,
} from './update-settings.js';
import {
  getGitHubRepository as upstreamGetGitHubRepository,
  detectNpmGlobalPrefix,
  resolveGitRemoteAndDefaultBranch,
} from '../../../.upstream/src/util/version-detect.js';
import { compareSemver } from '../../../.upstream/src/semver.js';
import { isUpdateCheckDisabled } from '../../../.upstream/src/util/config.js';
import { guardAbortedFetch } from '../../../.upstream/src/util/node-fetch.js';
import { redactText } from '../../../.upstream/src/util/redact.js';
import { getVersion } from '../../../.upstream/src/util/version.js';

const defaultUpdaterFetch = guardAbortedFetch(rawFetch as any) as unknown as typeof fetch;
const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
const PURELUKER_DEFAULT_REPO = { owner: 'jiozhaoyue', repo: 'PureLuker' };

export {
  detectNpmGlobalPrefix,
  resolveGitRemoteAndDefaultBranch,
};

export function getGitHubRepository(): { owner: string; repo: string } {
  const detected = upstreamGetGitHubRepository?.();
  if (detected && detected.owner && detected.repo && !(detected.owner === 'funnycups' && detected.repo === 'Luker')) {
    return detected;
  }
  return { ...PURELUKER_DEFAULT_REPO };
}

export function normalizeNpmUpdateTarget(input: unknown): string | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(raw) ? raw : null;
}

export function normalizeGitTagTarget(input: unknown): string | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  return /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(raw) ? raw : null;
}

export function buildNpmGlobalUpdateArgs({
  packageName,
  targetVersion,
  prefix = null,
}: {
  packageName: string;
  targetVersion: string;
  prefix?: string | null;
}): string[] {
  const args = ['install', '-g', `${packageName}@${targetVersion}`];
  if (prefix) args.push('--prefix', prefix);
  return args;
}

export async function executeServerUpdate(): Promise<{ started: false; updated: false; reason: string }> {
  return {
    started: false,
    updated: false,
    reason: 'Browser/static host updates automatically via GitHub Pages or Service Worker reload.',
  };
}

export function getGitUpdateStatus(_options: Record<string, unknown> = {}) {
  return {
    runId: 0,
    running: false,
    status: 'idle' as const,
    startedAt: null,
    finishedAt: null,
    updated: false,
    restartRecommended: false,
    lastError: null,
    logs: [],
    nextLogId: 1,
    hasMore: false,
  };
}

export function startGitUpdate(_options: Record<string, unknown> = {}) {
  return {
    started: false,
    reason: 'self_update_managed_by_host',
  };
}

function buildBrowserSafeGithubHeaders(): Record<string, string> {
  // Never emit custom User-Agent from browser runtime (triggers CORS preflight failures or Fetch TypeError).
  return {
    Accept: 'application/vnd.github+json',
  };
}

function mapReleasePayload(payload: any) {
  const assets = Array.isArray(payload?.assets) ? payload.assets : [];
  return {
    tagName: String(payload?.tag_name || ''),
    name: String(payload?.name || ''),
    htmlUrl: String(payload?.html_url || ''),
    publishedAt: payload?.published_at || null,
    body: String(payload?.body || ''),
    assets: assets.map((asset: any) => ({
      name: String(asset?.name || ''),
      url: String(asset?.browser_download_url || ''),
      size: Number(asset?.size) || 0,
    })),
  };
}

export async function fetchLatestRelease({
  apiBase = DEFAULT_GITHUB_API_BASE,
  fetchImpl = defaultUpdaterFetch,
  includePrerelease = false,
}: {
  apiBase?: string;
  fetchImpl?: typeof fetch;
  includePrerelease?: boolean;
} = {}) {
  const repository = getGitHubRepository();
  const base = String(apiBase || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, '');
  const releasesApiUrl = `${base}/repos/${repository.owner}/${repository.repo}/releases`;
  const releaseApiUrl = includePrerelease ? `${releasesApiUrl}?per_page=30` : `${releasesApiUrl}/latest`;
  const response = await fetchImpl(releaseApiUrl, {
    method: 'GET',
    headers: buildBrowserSafeGithubHeaders(),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitHub API returned HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (!includePrerelease) {
    return payload && payload.tag_name ? mapReleasePayload(payload) : null;
  }
  const list = Array.isArray(payload) ? payload.filter((r: any) => r && !r.draft && r.tag_name) : [];
  if (list.length === 0) return null;
  list.sort((a: any, b: any) => compareSemver(String(b.tag_name), String(a.tag_name)));
  return mapReleasePayload(list[0]);
}

export function selectDesktopAsset(assets: Array<{ name: string; url: string; size: number }>, platform: string, arch: string) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const p = String(platform || '').toLowerCase();
  const a = String(arch || '').toLowerCase();
  return assets.find((asset) => {
    const n = asset.name.toLowerCase();
    return (!p || n.includes(p)) && (!a || n.includes(a));
  }) || null;
}

export function isLiteApkAsset(fileName: string): boolean {
  return /lite.*\.apk$/i.test(String(fileName || ''));
}

export function selectApkAsset(assets: Array<{ name: string; url: string; size: number }>, _supportedAbis: string[] = [], opts: { flavor?: 'full' | 'lite' } = {}) {
  if (!Array.isArray(assets)) return null;
  const apks = assets.filter((a) => String(a?.name || '').toLowerCase().endsWith('.apk'));
  if (apks.length === 0) return null;
  if (opts.flavor === 'lite') return apks.find((a) => isLiteApkAsset(a.name)) || apks[0];
  return apks.find((a) => !isLiteApkAsset(a.name)) || apks[0];
}

export async function fetchLatestApkReleaseInfo({ includePrerelease = false, abis = [], flavor = 'full' as const } = {}) {
  const release = await fetchLatestRelease({ includePrerelease });
  if (!release) return null;
  return {
    release,
    asset: selectApkAsset(release.assets, abis, { flavor }),
  };
}

export async function fetchLatestNpmDevVersion() {
  return null;
}

export async function fetchDevBranchStatus({
  currentRevision = null,
  defaultBranch = 'main',
  apiBase = DEFAULT_GITHUB_API_BASE,
  fetchImpl = defaultUpdaterFetch,
}: {
  currentRevision?: string | null;
  defaultBranch?: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
} = {}) {
  const repository = getGitHubRepository();
  const base = String(apiBase || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, '');
  const branch = defaultBranch === 'release' ? 'main' : (defaultBranch || 'main');
  const url = `${base}/repos/${repository.owner}/${repository.repo}/commits?sha=${encodeURIComponent(branch)}&per_page=1`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: buildBrowserSafeGithubHeaders(),
  });
  if (!res.ok) throw new Error(`GitHub API returned HTTP ${res.status}`);
  const list = (await res.json()) as any[];
  const latest = Array.isArray(list) ? list[0] : null;
  const sha = latest?.sha ? String(latest.sha).slice(0, 9) : null;
  return {
    branch,
    targetRevision: sha,
    matchedCurrent: Boolean(currentRevision && sha && currentRevision.toLowerCase().startsWith(sha.toLowerCase())),
    commit: latest ? { sha: sha || '', message: String(latest?.commit?.message || '').split('\n')[0] } : null,
  };
}

export function resolveUpdateAction({ status, target }: { status?: string; target?: any } = {}) {
  if (status === 'update_available' && target?.htmlUrl) {
    return { kind: 'open-release', url: target.htmlUrl };
  }
  return { kind: 'none' };
}

function buildCurrentIdentity(versionInfo: any) {
  const g = globalThis as Record<string, any>;
  const isSingleFile = Boolean(g.__PL_SINGLEFILE_VFS__) || g.location?.protocol === 'file:';
  const runtimeVer = typeof g.__PURELUKER_SHIM__?.version === 'string'
    ? g.__PURELUKER_SHIM__.version
    : (versionInfo?.lukerVersion || '0.1.0-rc.2');
  return {
    lukerVersion: runtimeVer,
    pkgVersion: versionInfo?.pkgVersion || '1.20.1',
    gitRevision: versionInfo?.gitRevision || null,
    gitBranch: versionInfo?.gitBranch || 'main',
    gitTag: versionInfo?.gitTag || `v${runtimeVer}`,
    deploymentKind: isSingleFile ? 'local-fs' : 'pages-static',
  };
}

export async function checkForUpdates({
  ring = undefined,
  versionInfo = undefined,
  updateCheckDisabled = undefined,
  savedRing = undefined,
  apiBase = undefined,
  fetchImpl = defaultUpdaterFetch,
  manual = false,
}: {
  ring?: UpdateRing | string | null;
  client?: any;
  manual?: boolean;
  versionInfo?: any;
  updateCheckDisabled?: boolean;
  savedRing?: UpdateRing | string | null;
  repoDir?: string;
  apiBase?: string;
  npmRegistryBase?: string;
  fetchImpl?: typeof fetch;
} = {}) {
  const disabled = updateCheckDisabled !== undefined ? Boolean(updateCheckDisabled) : isUpdateCheckDisabled();
  if (disabled) {
    return {
      ringConfigured: false,
      ring: null,
      updateCheckDisabled: true,
      isLatest: true,
      autoPromptSuppressed: true,
      status: 'up_to_date',
      reason: null,
      current: null,
      target: null,
      action: { kind: 'none' },
    };
  }

  const resolvedVersionInfo = versionInfo ?? (await getVersion());
  const current = buildCurrentIdentity(resolvedVersionInfo);

  let activeRing: UpdateRing | null = null;
  if (ring !== undefined && ring !== null && ring !== '') {
    activeRing = normalizeUpdateRing(ring);
    if (activeRing === null) {
      throw new Error(`Invalid update ring: ${String(ring)}`);
    }
  } else {
    activeRing = savedRing !== undefined ? normalizeUpdateRing(savedRing) : await getUpdateRing();
  }

  if (activeRing === null) {
    activeRing = detectDefaultBrowserUpdateRing();
  }

  // Local FS / Offline Locked channel: never hit GitHub API, always succeed cleanly.
  if (activeRing === 'local-fs') {
    return {
      ringConfigured: true,
      ring: 'local-fs',
      isLatest: true,
      autoPromptSuppressed: true,
      status: 'up_to_date',
      reason: 'local_fs_locked',
      current,
      target: {
        version: current.lukerVersion,
        tagName: current.gitTag,
        notes: '本地文件系统 / 离线模式已启用：通道已锁定，仅使用本地静态资产与 IndexedDB。',
      },
      action: { kind: 'none' },
    };
  }

  const repository = getGitHubRepository();

  // GitHub Pages Auto-Update & Release channels: query PureLuker releases gracefully without preflight UA.
  // Never trap the user in a deadlocked error modal when switching channels or when offline/rate-limited.
  try {
    if (activeRing === 'dev') {
      const devStatus = await fetchDevBranchStatus({
        currentRevision: current.gitRevision,
        defaultBranch: 'main',
        apiBase,
        fetchImpl,
      });
      const target = {
        revision: devStatus.targetRevision,
        branch: devStatus.branch,
        htmlUrl: `https://github.com/${repository.owner}/${repository.repo}/commits/${devStatus.branch}`,
      };
      const hasNew = Boolean(devStatus.targetRevision && current.gitRevision && !devStatus.matchedCurrent);
      return {
        ringConfigured: true,
        ring: activeRing,
        isLatest: !hasNew,
        autoPromptSuppressed: !hasNew,
        status: hasNew ? 'update_available' : 'up_to_date',
        reason: hasNew ? 'upgrade' : null,
        current,
        target,
        action: resolveUpdateAction({ status: hasNew ? 'update_available' : 'up_to_date', target }),
      };
    }

    const includePrerelease = activeRing === 'prerelease' || activeRing === 'pages-auto';
    const release = await fetchLatestRelease({
      apiBase,
      fetchImpl,
      includePrerelease,
    });

    if (!release) {
      return {
        ringConfigured: true,
        ring: activeRing,
        isLatest: true,
        autoPromptSuppressed: true,
        status: 'up_to_date',
        reason: activeRing === 'pages-auto' ? 'pages_auto_sync' : null,
        current,
        target: { version: current.lukerVersion, tagName: current.gitTag },
        action: { kind: 'none' },
      };
    }

    const targetVer = release.tagName.replace(/^v/i, '');
    const cmp = compareSemver(targetVer, current.lukerVersion);
    const hasUpdate = cmp > 0;
    const target = {
      tagName: release.tagName,
      version: targetVer,
      name: release.name,
      htmlUrl: release.htmlUrl,
      publishedAt: release.publishedAt,
      body: release.body,
    };

    return {
      ringConfigured: true,
      ring: activeRing,
      isLatest: !hasUpdate,
      autoPromptSuppressed: !hasUpdate,
      status: hasUpdate ? 'update_available' : 'up_to_date',
      reason: hasUpdate ? 'upgrade' : (activeRing === 'pages-auto' ? 'pages_auto_sync' : null),
      current,
      target,
      action: resolveUpdateAction({ status: hasUpdate ? 'update_available' : 'up_to_date', target }),
    };
  } catch (error: any) {
    const message = redactText(error?.message || error || 'Offline or GitHub API rate-limited');
    // Crucial architectural fix: gracefully degrade instead of returning status='error' during channel selection
    // or Pages auto-update mode so the UI never locks the user out of choosing/saving channels.
    return {
      ringConfigured: true,
      ring: activeRing,
      updateCheckFailed: false,
      offlineDegraded: true,
      updateCheckNote: message,
      isLatest: true,
      autoPromptSuppressed: true,
      status: 'up_to_date',
      reason: manual ? 'remote_unreachable_graceful' : 'offline_degraded',
      current,
      target: {
        version: current.lukerVersion,
        tagName: current.gitTag,
        notes: activeRing === 'pages-auto'
          ? `Pages 自动更新通道已就绪（当前版本 ${current.lukerVersion}，远端查询已优雅降级：${message}）`
          : `通道已切换为 ${activeRing}（远端版本检查暂不可达，已本地生效：${message}）`,
      },
      action: { kind: 'none' },
    };
  }
}
