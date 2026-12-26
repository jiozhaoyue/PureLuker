#!/usr/bin/env node
/**
 * Static gate for GitHub Actions workflow DAGs (.github/workflows/*.yml).
 *
 * Detects the "transitive skip" trap:
 * If a job J depends (directly or transitively) on an ancestor job that has a
 * job-level `if:` condition (so that ancestor may end in `skipped`), and J does
 * NOT explicitly include `always()` in its own job-level `if:`, GitHub Actions'
 * implicit `success()` condition evaluates to false whenever the ancestor is
 * skipped — silently skipping J (e.g. deploy-pages) while still marking the
 * workflow run green.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WF_DIR = path.join(ROOT, '.github', 'workflows');

function parseNeedsValue(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  }
  return [trimmed.replace(/^['"]|['"]$/g, '')].filter(Boolean);
}

export function parseWorkflowJobs(yamlText) {
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n');
  const jobs = new Map();
  let inJobs = false;
  let currentJob = null;
  let inNeedsList = false;

  for (const line of lines) {
    if (!inJobs) {
      if (/^jobs:\s*(#.*)?$/.test(line)) inJobs = true;
      continue;
    }
    if (/^[a-zA-Z0-9_-]+:/.test(line)) {
      break;
    }
    const jobMatch = line.match(/^  ([a-zA-Z0-9_-]+):\s*(#.*)?$/);
    if (jobMatch) {
      currentJob = { id: jobMatch[1], needs: [], ifExpr: '' };
      jobs.set(currentJob.id, currentJob);
      inNeedsList = false;
      continue;
    }
    if (!currentJob) continue;

    if (inNeedsList) {
      const itemMatch = line.match(/^      -\s+([^#]+)/);
      if (itemMatch) {
        currentJob.needs.push(itemMatch[1].trim().replace(/^['"]|['"]$/g, ''));
        continue;
      }
      if (/^    [a-zA-Z0-9_-]+:/.test(line)) {
        inNeedsList = false;
      }
    }

    const needsInline = line.match(/^    needs:\s*(.*)$/);
    if (needsInline) {
      const val = needsInline[1].replace(/#.*$/, '').trim();
      if (!val) {
        inNeedsList = true;
      } else {
        currentJob.needs.push(...parseNeedsValue(val));
      }
      continue;
    }

    const ifMatch = line.match(/^    if:\s*(.+)$/);
    if (ifMatch) {
      currentJob.ifExpr = ifMatch[1].trim();
    }
  }
  return jobs;
}

export function auditWorkflowDag(filename, yamlText) {
  const jobs = parseWorkflowJobs(yamlText);
  const errors = [];

  // Jobs with an explicit `if:` that can cause them to be skipped.
  const canSkip = new Set();
  for (const [id, job] of jobs) {
    if (job.ifExpr && !/^(\$\{\{\s*)?always\(\)(\s*\}\})?$/.test(job.ifExpr)) {
      canSkip.add(id);
    }
  }

  function findConditionalAncestors(jobId, visited = new Set()) {
    const job = jobs.get(jobId);
    if (!job) return [];
    const found = [];
    for (const dep of job.needs) {
      if (visited.has(dep)) continue;
      visited.add(dep);
      if (canSkip.has(dep)) found.push(dep);
      found.push(...findConditionalAncestors(dep, visited));
    }
    return found;
  }

  for (const [id, job] of jobs) {
    if (!job.needs.length) continue;
    const condAncestors = [...new Set(findConditionalAncestors(id))];
    if (!condAncestors.length) continue;
    // Only flag when an ancestor is bypassed by an intermediate job using `always()`
    // (which allows a skipped ancestor to flow into a downstream job that lacks `always()`).
    const hasBypassIntermediate = job.needs.some((dep) => {
      const depJob = jobs.get(dep);
      return depJob && depJob.ifExpr.includes('always()');
    });
    if (hasBypassIntermediate && !job.ifExpr.includes('always()')) {
      errors.push(
        `${filename}: job "${id}" depends on "${job.needs.join(', ')}" which recovers from conditional ancestor(s) [${condAncestors.join(', ')}], but "${id}" lacks always() in its job-level \`if:\` and will be silently skipped by GitHub Actions.`,
      );
    }
  }

  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = fs.readdirSync(WF_DIR).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort();
  const allErrors = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(WF_DIR, f), 'utf8');
    allErrors.push(...auditWorkflowDag(f, text));
  }
  if (allErrors.length) {
    console.error('[check-workflow-dag] FAILED:\n' + allErrors.map((e) => '  - ' + e).join('\n'));
    process.exit(1);
  }
  console.log(`[check-workflow-dag] PASSED: audited ${files.length} workflow files (0 transitive-skip traps).`);
}
