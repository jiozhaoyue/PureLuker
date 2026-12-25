#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Mirrors funnycups/Luker's release metadata model for PureLuker:
// - Single-axis PL SemVer with 3 tiers: dev (push main), prerelease (vX.Y.Z-alpha/beta/rc.N), stable (vX.Y.Z).
// - Embeds upstream lock metadata (tag / commit) into Release notes & Docker OCI labels without polluting git tags.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function formatUtcDateStamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date for dev version: ${String(date)}`);
  }
  const y = String(d.getUTCFullYear());
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function buildDevVersion(pkgVersion, { date = new Date(), runNumber = 0, sha = '0000000' } = {}) {
  const match = String(pkgVersion || '').trim().match(SEMVER_RE);
  if (!match) throw new Error(`Invalid package.json version: ${String(pkgVersion)}`);
  const parsedRun = Number(runNumber);
  if (!Number.isInteger(parsedRun) || parsedRun < 0) {
    throw new Error(`Invalid runNumber: ${String(runNumber)}`);
  }
  const shortSha = String(sha || '').trim().toLowerCase().slice(0, 7);
  if (!/^[0-9a-f]{7}$/.test(shortSha)) {
    throw new Error(`Invalid commit sha: ${String(sha)}`);
  }
  const [, major, minor, patch, pre = ''] = match;
  const suffix = `dev.${formatUtcDateStamp(date)}.${parsedRun}.g${shortSha}`;
  if (pre) return `${major}.${minor}.${patch}-${pre}.${suffix}`;
  return `${major}.${minor}.${Number(patch) + 1}-0.${suffix}`;
}

export function resolveChannel(version) {
  const match = String(version || '').trim().match(SEMVER_RE);
  if (!match) throw new Error(`Invalid SemVer version: ${String(version)}`);
  const pre = match[4];
  if (!pre) return 'latest';
  const leading = pre.split('.')[0].toLowerCase();
  if (!leading || /^\d+$/.test(leading)) return 'next';
  return leading;
}

function readCargoVersion(cargoPath) {
  const text = fs.readFileSync(cargoPath, 'utf8');
  const pkgSection = text.match(/\[package\]([\s\S]*?)(?:\n\[|$)/);
  const block = pkgSection ? pkgSection[1] : text;
  const m = block.match(/^\s*version\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error(`Could not find [package].version in ${cargoPath}`);
  return m[1];
}

export function resolveReleaseMeta({
  eventName = '',
  ref = '',
  refName = '',
  inputTag = '',
  repository = 'jiozhaoyue/PureLuker',
  runNumber = '0',
  sha = '0000000',
  cwd = process.cwd(),
  date = new Date(),
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  const tauriConf = JSON.parse(fs.readFileSync(path.join(cwd, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const cargoVersion = readCargoVersion(path.join(cwd, 'src-tauri', 'Cargo.toml'));
  const lockPath = path.join(cwd, 'upstream.lock.json');
  const lock = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, 'utf8')) : {};

  const normInput = String(inputTag || '').trim();
  const isTagPush = eventName === 'push' && String(ref).startsWith('refs/tags/');
  const isDispatchTag = eventName === 'workflow_dispatch' && normInput !== '' && normInput.toLowerCase() !== 'dev';
  const image = `ghcr.io/${String(repository).toLowerCase()}`;
  const upstreamRepo = lock.repository || 'funnycups/Luker';
  const upstreamTag = lock.tag || lock.branch || 'release';
  const upstreamCommit = lock.commit || '';
  const upstreamShort = upstreamCommit ? upstreamCommit.slice(0, 8) : '';

  if (isTagPush || isDispatchTag) {
    const tag = isDispatchTag ? normInput : (String(refName || '').trim() || String(ref).replace(/^refs\/tags\//, ''));
    const version = tag.replace(/^v/, '');
    if (!SEMVER_RE.test(version)) {
      throw new Error(`Invalid SemVer tag: ${tag}`);
    }
    if (version !== pkg.version || version !== tauriConf.version || version !== cargoVersion) {
      throw new Error(
        `Version mismatch: tag=${version} package.json=${pkg.version} tauri.conf.json=${tauriConf.version} Cargo.toml=${cargoVersion}`,
      );
    }
    const channel = resolveChannel(version);
    const prerelease = channel !== 'latest';
    const mode = prerelease ? 'prerelease' : 'stable';
    return {
      mode,
      tag,
      version,
      channel,
      prerelease,
      image,
      upstreamRepo,
      upstreamTag,
      upstreamCommit,
      upstreamShort,
      isTag: true,
    };
  }

  const devVersion = buildDevVersion(pkg.version, { date, runNumber, sha });
  return {
    mode: 'dev',
    tag: '',
    version: devVersion,
    channel: 'dev',
    prerelease: true,
    image,
    upstreamRepo,
    upstreamTag,
    upstreamCommit,
    upstreamShort,
    isTag: false,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check-versions');
  const meta = resolveReleaseMeta({
    eventName: checkOnly ? 'workflow_dispatch' : (process.env.GITHUB_EVENT_NAME || ''),
    ref: process.env.GITHUB_REF || '',
    refName: process.env.GITHUB_REF_NAME || '',
    inputTag: checkOnly
      ? `v${JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).version}`
      : (process.env.INPUT_TAG || ''),
    repository: process.env.GITHUB_REPOSITORY || 'jiozhaoyue/PureLuker',
    runNumber: process.env.GITHUB_RUN_NUMBER || '0',
    sha: process.env.GITHUB_SHA || '0000000',
  });

  if (checkOnly) {
    console.log(`[release-meta] Versions aligned: ${meta.version} (upstream: ${meta.upstreamRepo} ${meta.upstreamTag} ${meta.upstreamShort})`);
    return;
  }

  const lines = [
    `mode=${meta.mode}`,
    `tag=${meta.tag}`,
    `version=${meta.version}`,
    `channel=${meta.channel}`,
    `prerelease=${meta.prerelease}`,
    `image=${meta.image}`,
    `is_tag=${meta.isTag}`,
    `upstream_repo=${meta.upstreamRepo}`,
    `upstream_tag=${meta.upstreamTag}`,
    `upstream_commit=${meta.upstreamCommit}`,
    `upstream_short=${meta.upstreamShort}`,
  ];
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8');
  } else {
    process.stdout.write(`${lines.join('\n')}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
