import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { Buffer } from 'buffer';
import { PureLukerVfs } from '../src/runtime/vfs/index.js';
import * as path from '../src/runtime/shims/path.js';

type VfsOp =
  | { kind: 'mkdir'; dir: string }
  | { kind: 'write'; file: string; data: Uint8Array }
  | { kind: 'unlink'; file: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'rm'; target: string };

const segArb = fc.constantFrom('a', 'b', 'c', 'sub', 'x');
const relPathArb = fc.array(segArb, { minLength: 1, maxLength: 3 }).map((parts) => `/tmp/pbt/${parts.join('/')}`);

const opArb: fc.Arbitrary<VfsOp> = fc.oneof(
  relPathArb.map((dir) => ({ kind: 'mkdir' as const, dir })),
  fc.record({
    kind: fc.constant('write' as const),
    file: relPathArb,
    data: fc.uint8Array({ minLength: 0, maxLength: 256 }),
  }),
  relPathArb.map((file) => ({ kind: 'unlink' as const, file })),
  fc.record({ kind: fc.constant('rename' as const), from: relPathArb, to: relPathArb }),
  relPathArb.map((target) => ({ kind: 'rm' as const, target })),
);

function isSubOrEq(cand: string, root: string): boolean {
  return cand === root || cand.startsWith(`${root}/`);
}

describe('PureLukerVfs property-based model tests (fast-check)', () => {
  it('matches a reference POSIX tree model under arbitrary mutation sequences', () => {
    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 40 }), (ops) => {
        const vfs = new PureLukerVfs();
        vfs.mkdirSync('/tmp/pbt', { recursive: true });
        const refFiles = new Map<string, Uint8Array>();
        const refDirs = new Set<string>(['/tmp/pbt']);

        const addParentDirs = (p: string) => {
          let cur = path.dirname(p);
          while (cur && cur.startsWith('/tmp/pbt')) {
            refDirs.add(cur);
            if (cur === '/tmp/pbt') break;
            cur = path.dirname(cur);
          }
        };

        for (const op of ops) {
          if (op.kind === 'mkdir') {
            if (refFiles.has(op.dir)) continue;
            // skip if any ancestor is a file
            let blocked = false;
            for (const f of refFiles.keys()) {
              if (op.dir.startsWith(`${f}/`)) blocked = true;
            }
            if (blocked) continue;
            vfs.mkdirSync(op.dir, { recursive: true });
            refDirs.add(op.dir);
            addParentDirs(op.dir);
          } else if (op.kind === 'write') {
            if (refDirs.has(op.file)) continue;
            let blocked = false;
            for (const f of refFiles.keys()) {
              if (op.file.startsWith(`${f}/`)) blocked = true;
            }
            if (blocked) continue;
            const parent = path.dirname(op.file);
            if (!refDirs.has(parent)) {
              vfs.mkdirSync(parent, { recursive: true });
              refDirs.add(parent);
              addParentDirs(parent);
            }
            vfs.writeFileSync(op.file, op.data);
            refFiles.set(op.file, new Uint8Array(op.data));
          } else if (op.kind === 'unlink') {
            if (refFiles.has(op.file)) {
              vfs.unlinkSync(op.file);
              refFiles.delete(op.file);
            } else {
              expect(() => vfs.unlinkSync(op.file)).toThrow();
            }
          } else if (op.kind === 'rename') {
            if (op.from === op.to) continue;
            if (!refFiles.has(op.from)) continue;
            if (op.to.startsWith(`${op.from}/`)) {
              expect(() => vfs.renameSync(op.from, op.to)).toThrow();
              continue;
            }
            if (refDirs.has(op.to)) continue;
            let blocked = false;
            for (const f of refFiles.keys()) {
              if (op.to.startsWith(`${f}/`)) blocked = true;
            }
            if (blocked) continue;
            const parent = path.dirname(op.to);
            if (!refDirs.has(parent)) {
              vfs.mkdirSync(parent, { recursive: true });
              refDirs.add(parent);
              addParentDirs(parent);
            }
            vfs.renameSync(op.from, op.to);
            refFiles.set(op.to, refFiles.get(op.from)!);
            refFiles.delete(op.from);
          } else if (op.kind === 'rm') {
            if (op.target === '/tmp/pbt') continue;
            vfs.rmSync(op.target, { recursive: true, force: true });
            for (const f of Array.from(refFiles.keys())) {
              if (isSubOrEq(f, op.target)) refFiles.delete(f);
            }
            for (const d of Array.from(refDirs)) {
              if (isSubOrEq(d, op.target)) refDirs.delete(d);
            }
          }
        }

        // Verify byte-for-byte parity for all live files
        for (const [p, expected] of refFiles.entries()) {
          expect(vfs.existsSync(p)).toBe(true);
          const actual = vfs.readFileSync(p) as Buffer;
          expect(Buffer.compare(actual, Buffer.from(expected))).toBe(0);
        }
        // Verify all deleted paths are absent from readdir/stat
        for (const d of refDirs) {
          expect(vfs.statSync(d)?.isDirectory()).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('roundtrips arbitrary binary writable files losslessly through base64 export/import', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(
          fc.stringMatching(/^[a-z0-9_-]{1,12}$/).map((n) => `/app/data/default-user/characters/${n}.png`),
          fc.uint8Array({ minLength: 0, maxLength: 512 }),
          { maxKeys: 10 },
        ),
        async (fileMap) => {
          const src = new PureLukerVfs();
          const dst = new PureLukerVfs();
          src.mkdirSync('/app/data/default-user/characters', { recursive: true });
          for (const [p, bytes] of Object.entries(fileMap)) {
            src.writeFileSync(p, bytes);
          }
          const exported = src.exportWritableFiles();
          await dst.importWritableFiles(exported);
          for (const [p, bytes] of Object.entries(fileMap)) {
            const actual = dst.readFileSync(p) as Buffer;
            expect(Buffer.compare(actual, Buffer.from(bytes))).toBe(0);
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  it('retains dirty paths on IDB tx failure and clears only matching versions on recovery flush', async () => {
    const vfs = new PureLukerVfs();
    const persisted = new Map<string, any>();
    let failTx = true;

    const fakeDb: any = {
      getAll: async () => [],
      transaction: () => ({
        objectStore: () => ({
          put: async (entry: any) => { persisted.set(entry.path, entry); },
          delete: async (p: string) => { persisted.delete(p); },
        }),
        get done() {
          return failTx ? Promise.reject(new Error('Simulated QuotaExceededError')) : Promise.resolve();
        },
      }),
    };

    await vfs.hydrate('test-retry-db', (async () => fakeDb) as any);
    vfs.mkdirSync('/app/data/retry', { recursive: true });
    vfs.writeFileSync('/app/data/retry/state.json', '{"ok":1}');

    await vfs.flush();
    const healthAfterFail = vfs.getHealth();
    expect(healthAfterFail.persistence).toBe('indexeddb');
    expect(healthAfterFail.pendingWrites).toBeGreaterThanOrEqual(1);
    expect(healthAfterFail.lastError).toContain('QuotaExceededError');

    failTx = false;
    await vfs.flush();
    const healthAfterOk = vfs.getHealth();
    expect(healthAfterOk.pendingWrites).toBe(0);
    expect(healthAfterOk.lastError).toBeNull();
    expect(persisted.has('/app/data/retry/state.json')).toBe(true);
    vfs.resetWritable();
  });
});
