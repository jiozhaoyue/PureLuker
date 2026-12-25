import fastJsonPatch, { type Operation } from 'fast-json-patch';

export type JsonPatchOp = Operation;

function ensureParentObjects(root: unknown, pointer: string): void {
  if (!root || typeof root !== 'object' || !pointer.startsWith('/')) return;
  const segs = pointer.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: Record<string, unknown> = root as Record<string, unknown>;
  for (let i = 0; i < segs.length - 1; i++) {
    const key = segs[i]!;
    if (cur[key] == null || typeof cur[key] !== 'object') {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
}

/**
 * Immutable RFC 6902 JSON Patch (powered by `fast-json-patch`) + shallow merge helper
 * used by Luker's /patch endpoints (settings, characters, chats, worldinfo, presets, state).
 */
export function applyJsonPatch<T>(base: T, opsOrPatch: unknown): T {
  const root = structuredClone(base ?? ({} as T));
  if (!Array.isArray(opsOrPatch)) {
    if (opsOrPatch && typeof opsOrPatch === 'object' && root && typeof root === 'object' && !Array.isArray(root)) {
      return { ...(root as Record<string, unknown>), ...(opsOrPatch as Record<string, unknown>) } as T;
    }
    return root;
  }
  for (const op of opsOrPatch as Operation[]) {
    if (op && (op.op === 'add' || op.op === 'replace') && typeof op.path === 'string' && op.path !== '') {
      ensureParentObjects(root, op.path);
    }
  }
  const result = fastJsonPatch.applyPatch(root, opsOrPatch as Operation[], false, false);
  return result.newDocument as T;
}
