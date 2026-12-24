export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace' | 'test';
  path: string;
  value?: unknown;
}

function unescapeSegment(seg: string): string {
  return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}

function parsePointer(ptr: string): string[] {
  if (!ptr || ptr === '/') return [];
  if (!ptr.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer: ${ptr}`);
  }
  return ptr.slice(1).split('/').map(unescapeSegment);
}

/**
 * Minimal immutable JSON Patch (RFC 6902) + shallow merge helper used by
 * Luker's /patch endpoints (settings, characters, chats, worldinfo, presets, state).
 */
export function applyJsonPatch<T>(base: T, opsOrPatch: unknown): T {
  const root = structuredClone(base ?? ({} as T));
  if (!Array.isArray(opsOrPatch)) {
    if (opsOrPatch && typeof opsOrPatch === 'object' && root && typeof root === 'object' && !Array.isArray(root)) {
      return { ...(root as Record<string, unknown>), ...(opsOrPatch as Record<string, unknown>) } as T;
    }
    return root;
  }

  let currentRoot: unknown = root;
  for (const rawOp of opsOrPatch as JsonPatchOp[]) {
    if (!rawOp || typeof rawOp.op !== 'string' || typeof rawOp.path !== 'string') continue;
    const segs = parsePointer(rawOp.path);
    if (segs.length === 0) {
      if (rawOp.op === 'add' || rawOp.op === 'replace') {
        currentRoot = structuredClone(rawOp.value);
      } else if (rawOp.op === 'remove') {
        currentRoot = null;
      }
      continue;
    }

    let parent: Record<string, unknown> | unknown[] = currentRoot as Record<string, unknown>;
    for (let i = 0; i < segs.length - 1; i++) {
      const k = segs[i]!;
      const container = parent as Record<string, unknown>;
      if (container[k] == null || typeof container[k] !== 'object') {
        if (rawOp.op === 'add' || rawOp.op === 'replace') {
          container[k] = {};
        } else {
          break;
        }
      }
      parent = container[k] as Record<string, unknown> | unknown[];
    }

    const leaf = segs[segs.length - 1]!;
    if (Array.isArray(parent)) {
      const idx = leaf === '-' ? parent.length : Number(leaf);
      if (!Number.isFinite(idx)) continue;
      if (rawOp.op === 'add') parent.splice(idx, 0, structuredClone(rawOp.value));
      else if (rawOp.op === 'replace') parent[idx] = structuredClone(rawOp.value);
      else if (rawOp.op === 'remove') parent.splice(idx, 1);
    } else if (parent && typeof parent === 'object') {
      if (rawOp.op === 'add' || rawOp.op === 'replace') {
        parent[leaf] = structuredClone(rawOp.value);
      } else if (rawOp.op === 'remove') {
        delete parent[leaf];
      } else if (rawOp.op === 'test') {
        const expected = JSON.stringify(rawOp.value);
        const actual = JSON.stringify(parent[leaf]);
        if (expected !== actual) {
          throw new Error(`Patch test failed at ${rawOp.path}`);
        }
      }
    }
  }

  return currentRoot as T;
}
