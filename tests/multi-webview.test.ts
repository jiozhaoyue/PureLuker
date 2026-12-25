import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMultiWebViewGlue, MULTI_WV_ENABLED_KEY } from '../src/shim/multi-webview.js';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

describe('PureLuker generic Multi-WebView glue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults to disabled and blocks calls until enabled', async () => {
    const storage = createMemoryStorage();
    const backend = {
      kind: 'tauri' as const,
      open: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      hide: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      injectScript: vi.fn(async () => {}),
      postMessage: vi.fn(async () => {}),
      subscribe: vi.fn(() => () => {}),
    };

    const wv = createMultiWebViewGlue({ storage, backend });
    expect(wv.isEnabled()).toBe(false);
    expect(wv.isSupported()).toBe(true);
    await expect(wv.open('ext1', 'https://example.com')).rejects.toThrow(/disabled/i);
    expect(backend.open).not.toHaveBeenCalled();
  });

  it('supports lifecycle, script injection, bidirectional messages, idle auto-destroy, and disable cleanup', async () => {
    const storage = createMemoryStorage();
    const hostEmitter: { fn: ((id: string, payload: unknown) => void) | null } = { fn: null };
    const backend = {
      kind: 'tauri' as const,
      open: vi.fn(async () => {}),
      show: vi.fn(async () => {}),
      hide: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      injectScript: vi.fn(async () => {}),
      postMessage: vi.fn(async () => {}),
      subscribe: vi.fn((cb: (id: string, payload: unknown) => void) => {
        hostEmitter.fn = cb;
        return () => { hostEmitter.fn = null; };
      }),
    };

    const wv = createMultiWebViewGlue({ storage, backend });
    await wv.setEnabled(true);
    expect(storage.getItem(MULTI_WV_ENABLED_KEY)).toBe('1');

    const received: unknown[] = [];
    const off = wv.onMessage('worker1', (p) => received.push(p));

    await wv.open('worker1', 'https://aistudio.google.com', { visible: false, userAgentMode: 'chrome', idleTimeoutMs: 5000 });
    await wv.show('worker1');
    await wv.hide('worker1');
    await wv.injectScript('worker1', 'console.log(1)');
    await wv.postMessage('worker1', { ping: 1 });

    hostEmitter.fn?.('worker1', JSON.stringify({ pong: 2 }));
    expect(received).toEqual([{ pong: 2 }]);

    // Idle timeout auto-closes
    vi.advanceTimersByTime(5000);
    await Promise.resolve();
    expect(backend.close).toHaveBeenCalledWith('worker1');

    // Re-open and disable should immediately close all active webviews
    await wv.open('worker2', 'https://example.com', { idleTimeoutMs: 0 });
    await wv.setEnabled(false);
    expect(backend.close).toHaveBeenCalledWith('worker2');
    off();
  });
});
