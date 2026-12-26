import * as fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { vfs } from '../src/runtime/vfs/index.js';
import {
  getUpdateRing,
  normalizeUpdateRing,
  saveUpdateRing,
  VALID_UPDATE_RINGS,
} from '../src/runtime/shims/update-settings.js';
import { checkForUpdates } from '../src/runtime/shims/updater.js';

describe('Update Channel State Machine (SQLite-level Property & Fault-Injection Tests)', () => {
  beforeEach(() => {
    vfs.resetWritable();
    vfs.mkdirSync('/app/data/_storage', { recursive: true });
    vfs.mountReadOnlyFiles({
      '/app/package.json': Buffer.from(
        JSON.stringify({
          name: 'pureluker',
          version: '0.1.0-rc.2',
          repository: { type: 'git', url: 'https://github.com/jiozhaoyue/PureLuker.git' },
        }),
      ),
    });
  });

  it('persists every ring selection and never returns status=error or blocks channel switching under arbitrary network/GitHub faults', async () => {
    const faultModes = ['ok-newer', 'ok-same', 'http-403-ratelimit', 'http-404', 'http-500', 'network-throw'] as const;

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            ring: fc.constantFrom(...VALID_UPDATE_RINGS),
            fault: fc.constantFrom(...faultModes),
            manual: fc.boolean(),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        async (steps) => {
          vfs.resetWritable();
          vfs.mkdirSync('/app/data/_storage', { recursive: true });

          for (const step of steps) {
            const saved = await saveUpdateRing(step.ring);
            expect(saved.ring).toBe(step.ring);
            expect(await getUpdateRing()).toBe(step.ring);

            let fetchedCount = 0;
            let sawUserAgentHeader = false;

            const fakeFetch: typeof fetch = async (_url, init) => {
              fetchedCount++;
              const h = new Headers(init?.headers || {});
              if (h.has('user-agent')) sawUserAgentHeader = true;

              switch (step.fault) {
                case 'http-403-ratelimit':
                  return new Response('API rate limit exceeded', { status: 403 });
                case 'http-404':
                  return new Response('Not Found', { status: 404 });
                case 'http-500':
                  return new Response('Internal Server Error', { status: 500 });
                case 'network-throw':
                  throw new TypeError('Failed to fetch');
                case 'ok-newer':
                  return new Response(
                    JSON.stringify(
                      step.ring === 'dev'
                        ? [{ sha: 'abcdef1234567890', commit: { message: 'feat: newer' } }]
                        : { tag_name: 'v99.0.0', name: 'v99.0.0', html_url: 'https://github.com/jiozhaoyue/PureLuker/releases/tag/v99.0.0', assets: [] },
                    ),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                  );
                default:
                  return new Response(
                    JSON.stringify(
                      step.ring === 'dev'
                        ? [{ sha: '0000000000000000', commit: { message: 'same' } }]
                        : { tag_name: 'v0.1.0-rc.2', name: 'v0.1.0-rc.2', html_url: 'https://github.com/jiozhaoyue/PureLuker/releases/tag/v0.1.0-rc.2', assets: [] },
                    ),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                  );
              }
            };

            const res = await checkForUpdates({
              ring: step.ring,
              manual: step.manual,
              versionInfo: { lukerVersion: '0.1.0-rc.2', pkgVersion: '1.20.1', gitRevision: '000000000' },
              updateCheckDisabled: false,
              fetchImpl: fakeFetch,
            });

            expect(sawUserAgentHeader).toBe(false);
            expect(res.ring).toBe(step.ring);
            expect(res.status).not.toBe('error');
            expect(['up_to_date', 'update_available']).toContain(res.status);
            if (step.ring === 'local-fs') {
              expect(fetchedCount).toBe(0);
              expect(res.status).toBe('up_to_date');
            }
            expect(await getUpdateRing()).toBe(step.ring);
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  it('normalizes aliases for local fs and pages auto channels cleanly', () => {
    expect(normalizeUpdateRing('pages-auto')).toBe('pages-auto');
    expect(normalizeUpdateRing('pages')).toBe('pages-auto');
    expect(normalizeUpdateRing('local-fs')).toBe('local-fs');
    expect(normalizeUpdateRing('fs')).toBe('local-fs');
    expect(normalizeUpdateRing('offline')).toBe('local-fs');
    expect(normalizeUpdateRing('invalid-xyz')).toBeNull();
  });
});
