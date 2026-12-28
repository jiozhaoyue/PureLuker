#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const CONTRACT_PATH = path.join(ROOT, 'contracts', 'architecture.json');

if (!fs.existsSync(CONTRACT_PATH)) {
  console.error(`[check:docs-sync] Missing contract SSOT: ${CONTRACT_PATH}`);
  process.exit(1);
}

const contract = JSON.parse(fs.readFileSync(CONTRACT_PATH, 'utf8'));

function renderDistributionTable() {
  const rows = [
    '| 分发形态 | 双核热切换 | 接任意后端 | 持久化可靠性 | 状态 |',
    '| :--- | :--- | :--- | :--- | :--- |',
  ];
  for (const d of contract.distributions) {
    rows.push(
      `| **${d.name}** | ${d.dualEngineSwitch} | ${d.remoteBackend ? '支持' : '—'} | ${d.persistence} | \`${d.status}\` |`,
    );
  }
  return rows.join('\n');
}

function renderHostAnchorBlock() {
  const a = contract.hostAnchor;
  return [
    '| 契约项 | 唯一真源声明 |',
    '| :--- | :--- |',
    `| 唯一 DOM 锚点 ID | \`#${a.elementId}\`（全页上限 \`${a.maxInjectedRoots}\` 个） |`,
    `| 主挂载目标 | \`${a.primaryMountSelector}\`（降级：\`${a.fallbackMode}\`） |`,
    `| Shadow DOM 面板 ID | \`#${a.shadowDomPanelId}\`（Tabs: ${a.tabs.map((t) => `\`${t}\``).join(' / ')}） |`,
    `| 豁免白名单 | ${a.allowedExclusions.join('；')} |`,
    `| 引擎列表 | ${contract.engines.map((e) => `\`${e.id}\` (${e.label}${e.default ? ', default' : ''})`).join(' / ')} |`,
    `| 引擎配置分槽 | 共享 \`${contract.dataSlots.sharedDataRoot}\`，分槽 \`${contract.dataSlots.engineSlotsDir}\` |`,
  ].join('\n');
}

function syncBlock(fileRel, marker, generated) {
  const abs = path.join(ROOT, fileRel);
  if (!fs.existsSync(abs)) {
    return { ok: false, reason: `missing file ${fileRel}` };
  }
  const startTag = `<!-- AUTO-GENERATED:${marker}:START -->`;
  const endTag = `<!-- AUTO-GENERATED:${marker}:END -->`;
  const raw = fs.readFileSync(abs, 'utf8');
  const replacement = `${startTag}\n${generated}\n${endTag}`;

  let next;
  const sIdx = raw.indexOf(startTag);
  const eIdx = raw.indexOf(endTag);
  if (sIdx !== -1 && eIdx !== -1 && eIdx > sIdx) {
    next = raw.slice(0, sIdx) + replacement + raw.slice(eIdx + endTag.length);
  } else {
    next = raw.trimEnd() + `\n\n## 自动同步契约快照（\`contracts/architecture.json\`）\n\n${replacement}\n`;
  }

  if (raw === next) return { ok: true, changed: false };
  if (WRITE) {
    fs.writeFileSync(abs, next, 'utf8');
    return { ok: true, changed: true };
  }
  return { ok: false, reason: `${fileRel} [${marker}] is out of sync with contracts/architecture.json (run: npm run docs:sync)` };
}

const checks = [
  syncBlock('docs/CompatibilityMatrix.md', 'DISTRIBUTION_MATRIX', renderDistributionTable()),
  syncBlock('docs/pl-injections.md', 'HOST_ANCHOR_CONTRACT', renderHostAnchorBlock()),
];

const failed = checks.filter((c) => !c.ok);
if (failed.length > 0) {
  for (const f of failed) console.error(`[check:docs-sync] FAIL: ${f.reason}`);
  process.exit(1);
}
const changed = checks.filter((c) => c.changed).length;
console.log(`[check:docs-sync] PASS (${checks.length} blocks verified${WRITE ? `, ${changed} updated` : ''}).`);
