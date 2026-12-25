/**
 * Web Platform progressive enhancement helpers for PureLuker:
 * - Persistent Storage (`navigator.storage.persist()`)
 * - Offline Service Worker registration (`./sw.js`)
 * - Cross-tab synchronization (`BroadcastChannel`)
 * - Screen Wake Lock (`navigator.wakeLock`) for long streams / LAN transfers
 */

export interface TabMessage {
  type: 'data-updated' | 'storage-restored' | 'host-mode-changed';
  store?: string;
  ts: number;
}

export interface WebPlatformApi {
  requestPersistentStorage(): Promise<boolean>;
  registerOfflineServiceWorker(): Promise<boolean>;
  broadcast(msg: Omit<TabMessage, 'ts'>): void;
  onTabMessage(handler: (msg: TabMessage) => void): () => void;
  acquireWakeLock(): Promise<boolean>;
  releaseWakeLock(): Promise<void>;
  isWakeLockActive(): boolean;
}

const CHANNEL_NAME = 'pureluker_tabs_v1';

export function createWebPlatformApi(): WebPlatformApi {
  let channel: BroadcastChannel | null = null;
  let wakeLockSentinel: { release: () => Promise<void>; released?: boolean } | null = null;
  const listeners = new Set<(msg: TabMessage) => void>();

  const ensureChannel = (): BroadcastChannel | null => {
    if (channel) return channel;
    if (typeof BroadcastChannel === 'undefined') return null;
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (ev) => {
        const data = ev.data as TabMessage | undefined;
        if (data && typeof data.type === 'string') {
          for (const fn of listeners) {
            try { fn(data); } catch {}
          }
        }
      };
      return channel;
    } catch {
      return null;
    }
  };

  return {
    async requestPersistentStorage(): Promise<boolean> {
      try {
        const storage = (typeof navigator !== 'undefined' ? (navigator as any).storage : undefined);
        if (!storage || typeof storage.persist !== 'function') return false;
        if (typeof storage.persisted === 'function' && (await storage.persisted())) return true;
        return Boolean(await storage.persist());
      } catch {
        return false;
      }
    },

    async registerOfflineServiceWorker(): Promise<boolean> {
      try {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
        if (typeof location === 'undefined') return false;
        // Skip file://, singlefile blob boot, and Tauri/Capacitor custom schemes unless http(s)
        if (location.protocol !== 'https:' && location.protocol !== 'http:') return false;
        if ((globalThis as any).__PL_SINGLEFILE_VFS__ || (globalThis as any).__PL_DISABLE_SW__) return false;
        const probe = await fetch('./sw.js', { method: 'HEAD', cache: 'no-store' }).catch(() => null);
        if (!probe || !probe.ok) return false;
        await navigator.serviceWorker.register('./sw.js', { scope: './' });
        return true;
      } catch {
        return false;
      }
    },

    broadcast(msg: Omit<TabMessage, 'ts'>): void {
      const ch = ensureChannel();
      if (!ch) return;
      try {
        ch.postMessage({ ...msg, ts: Date.now() });
      } catch {}
    },

    onTabMessage(handler: (msg: TabMessage) => void): () => void {
      ensureChannel();
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },

    async acquireWakeLock(): Promise<boolean> {
      try {
        const wl = typeof navigator !== 'undefined' ? (navigator as any).wakeLock : undefined;
        if (!wl || typeof wl.request !== 'function') return false;
        if (wakeLockSentinel && !wakeLockSentinel.released) return true;
        wakeLockSentinel = await wl.request('screen');
        return true;
      } catch {
        return false;
      }
    },

    async releaseWakeLock(): Promise<void> {
      try {
        if (wakeLockSentinel && !wakeLockSentinel.released) {
          await wakeLockSentinel.release();
        }
      } catch {}
      wakeLockSentinel = null;
    },

    isWakeLockActive(): boolean {
      return Boolean(wakeLockSentinel && !wakeLockSentinel.released);
    },
  };
}
