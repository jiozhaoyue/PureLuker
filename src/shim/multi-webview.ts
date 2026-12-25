/**
 * Minimal generic Multi-WebView glue (`window.__HOST_BRIDGE__.webview`).
 * Zero business logic; disabled by default (zero idle memory); opt-in via PureLuker settings.
 */

export interface MultiWebViewOpenOptions {
  visible?: boolean;
  userAgentMode?: 'default' | 'desktop' | 'chrome';
  idleTimeoutMs?: number;
}

export type MultiWebViewMessageHandler = (payload: unknown) => void;

export interface PureLukerMultiWebViewApi {
  readonly version: string;
  isEnabled: () => boolean;
  setEnabled: (enabled: boolean) => Promise<void>;
  isSupported: () => boolean;
  open: (id: string, url: string, opts?: MultiWebViewOpenOptions) => Promise<{ id: string; ok: boolean }>;
  show: (id: string) => Promise<void>;
  hide: (id: string) => Promise<void>;
  close: (id: string) => Promise<void>;
  injectScript: (id: string, code: string) => Promise<void>;
  postMessage: (id: string, payload: unknown) => Promise<void>;
  onMessage: (id: string, handler: MultiWebViewMessageHandler) => () => void;
}

export const MULTI_WV_ENABLED_KEY = 'host_multi_wv_enabled_v1';
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

interface NativeMultiWvBackend {
  kind: 'tauri' | 'capacitor' | 'harmony';
  open: (id: string, url: string, opts: Required<MultiWebViewOpenOptions>) => Promise<void>;
  show: (id: string) => Promise<void>;
  hide: (id: string) => Promise<void>;
  close: (id: string) => Promise<void>;
  injectScript: (id: string, code: string) => Promise<void>;
  postMessage: (id: string, payload: string) => Promise<void>;
  subscribe: (cb: (id: string, payload: unknown) => void) => () => void;
}

function detectNativeBackend(): NativeMultiWvBackend | null {
  const g = globalThis as any;

  // 1. Tauri 2 Desktop Shell (supports both __TAURI__ global and __TAURI_INTERNALS__)
  const tauriInvoke =
    typeof g.__TAURI__?.core?.invoke === 'function'
      ? g.__TAURI__.core.invoke.bind(g.__TAURI__.core)
      : typeof g.__TAURI_INTERNALS__?.invoke === 'function'
        ? g.__TAURI_INTERNALS__.invoke.bind(g.__TAURI_INTERNALS__)
        : null;
  if (tauriInvoke) {
    const invoke = tauriInvoke;
    return {
      kind: 'tauri',
      open: (id, url, opts) =>
        invoke('host_wv_open', {
          req: {
            id,
            url,
            visible: opts.visible,
            user_agent_mode: opts.userAgentMode,
            idle_timeout_ms: opts.idleTimeoutMs,
          },
        }),
      show: (id) => invoke('host_wv_show', { id }),
      hide: (id) => invoke('host_wv_hide', { id }),
      close: (id) => invoke('host_wv_close', { id }),
      injectScript: (id, code) => invoke('host_wv_inject_script', { id, code }),
      postMessage: (id, payload) => invoke('host_wv_post_message', { id, payload }),
      subscribe: (cb) => {
        let unlisten: (() => void) | null = null;
        if (typeof g.__TAURI__?.event?.listen === 'function') {
          Promise.resolve(
            g.__TAURI__.event.listen('pureluker://wv-message', (ev: any) => {
              const data = ev?.payload;
              if (data && typeof data.id === 'string') {
                cb(data.id, data.payload);
              }
            }),
          ).then((fn: any) => {
            if (typeof fn === 'function') unlisten = fn;
          }).catch(() => {});
        }
        return () => {
          try { unlisten?.(); } catch {}
        };
      },
    };
  }

  // 2. Capacitor Mobile Shell (Android / iOS)
  const capPlugin = g.Capacitor?.Plugins?.PureLukerMultiWebView;
  if (capPlugin && typeof capPlugin.open === 'function') {
    return {
      kind: 'capacitor',
      open: (id, url, opts) =>
        capPlugin.open({
          id,
          url,
          visible: opts.visible,
          userAgentMode: opts.userAgentMode,
          idleTimeoutMs: opts.idleTimeoutMs,
        }),
      show: (id) => capPlugin.show({ id }),
      hide: (id) => capPlugin.hide({ id }),
      close: (id) => capPlugin.close({ id }),
      injectScript: (id, code) => capPlugin.injectScript({ id, code }),
      postMessage: (id, payload) => capPlugin.postMessage({ id, payload }),
      subscribe: (cb) => {
        let handle: any = null;
        if (typeof capPlugin.addListener === 'function') {
          Promise.resolve(
            capPlugin.addListener('wvMessage', (ev: any) => {
              if (ev && typeof ev.id === 'string') {
                cb(ev.id, ev.payload);
              }
            }),
          ).then((h: any) => {
            handle = h;
          }).catch(() => {});
        }
        return () => {
          try { handle?.remove?.(); } catch {}
        };
      },
    };
  }

  // 3. HarmonyOS ArkWeb Shell
  const harmony = g.PureLukerHarmonyMultiWebView;
  if (harmony && typeof harmony.open === 'function') {
    return {
      kind: 'harmony',
      open: async (id, url, opts) => {
        harmony.open(id, url, JSON.stringify(opts));
      },
      show: async (id) => { harmony.show(id); },
      hide: async (id) => { harmony.hide(id); },
      close: async (id) => { harmony.close(id); },
      injectScript: async (id, code) => { harmony.injectScript(id, code); },
      postMessage: async (id, payload) => { harmony.postMessage(id, payload); },
      subscribe: (cb) => {
        const handler = (ev: Event) => {
          const detail = (ev as CustomEvent)?.detail;
          if (detail && typeof detail.id === 'string') cb(detail.id, detail.payload);
        };
        if (typeof globalThis.addEventListener === 'function') {
          globalThis.addEventListener('host-webview-child-message', handler);
        }
        return () => {
          if (typeof globalThis.removeEventListener === 'function') {
            globalThis.removeEventListener('host-webview-child-message', handler);
          }
        };
      },
    };
  }

  return null;
}

export function readMultiWebViewEnabled(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): boolean {
  try {
    return storage?.getItem(MULTI_WV_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMultiWebViewEnabled(enabled: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  try {
    if (enabled) storage?.setItem(MULTI_WV_ENABLED_KEY, '1');
    else storage?.removeItem(MULTI_WV_ENABLED_KEY);
  } catch {}
}

export function createMultiWebViewGlue(options?: {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  backend?: NativeMultiWvBackend | null;
}): PureLukerMultiWebViewApi {
  const storage = options && 'storage' in options ? options.storage ?? null : (typeof localStorage !== 'undefined' ? localStorage : null);
  const getBackend = () => (options && 'backend' in options ? options.backend ?? null : detectNativeBackend());

  let enabled = readMultiWebViewEnabled(storage);
  const listeners = new Map<string, Set<MultiWebViewMessageHandler>>();
  const activeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const openIds = new Set<string>();
  let unsubNative: (() => void) | null = null;

  const ensureNativeSub = () => {
    if (unsubNative) return;
    const b = getBackend();
    if (!b) return;
    unsubNative = b.subscribe((id, payload) => {
      if (!enabled) return;
      let parsed = payload;
      if (typeof payload === 'string') {
        try { parsed = JSON.parse(payload); } catch {}
      }
      const set = listeners.get(id);
      if (set) {
        for (const fn of set) {
          try { fn(parsed); } catch {}
        }
      }
    });
  };

  const clearTimer = (id: string) => {
    const t = activeTimers.get(id);
    if (t) {
      clearTimeout(t);
      activeTimers.delete(id);
    }
  };

  const armIdleTimer = (id: string, timeoutMs: number) => {
    clearTimer(id);
    if (timeoutMs <= 0) return;
    const timer = setTimeout(() => {
      void api.close(id).catch(() => {});
    }, timeoutMs);
    activeTimers.set(id, timer);
  };

  const assertReady = (): NativeMultiWvBackend => {
    if (!enabled) {
      throw new Error('Multi-WebView glue is disabled in PureLuker settings.');
    }
    const b = getBackend();
    if (!b) {
      throw new Error('Multi-WebView native shell backend is not available in this environment.');
    }
    return b;
  };

  const api: PureLukerMultiWebViewApi = {
    version: '1.0.0',
    isEnabled: () => enabled,
    isSupported: () => getBackend() !== null,
    setEnabled: async (next: boolean) => {
      enabled = Boolean(next);
      writeMultiWebViewEnabled(enabled, storage);
      if (!enabled) {
        const b = getBackend();
        for (const id of Array.from(openIds)) {
          clearTimer(id);
          openIds.delete(id);
          if (b) {
            try { await b.close(id); } catch {}
          }
        }
        try { unsubNative?.(); } catch {}
        unsubNative = null;
      }
    },
    open: async (id, url, opts = {}) => {
      const b = assertReady();
      if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        throw new Error('Invalid WebView id');
      }
      if (!/^https?:\/\//i.test(url)) {
        throw new Error('Only http(s) URLs are allowed for Multi-WebView');
      }
      ensureNativeSub();
      const resolved: Required<MultiWebViewOpenOptions> = {
        visible: opts.visible ?? false,
        userAgentMode: opts.userAgentMode ?? 'chrome',
        idleTimeoutMs: opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
      };
      await b.open(id, url, resolved);
      openIds.add(id);
      armIdleTimer(id, resolved.idleTimeoutMs);
      return { id, ok: true };
    },
    show: async (id) => {
      const b = assertReady();
      await b.show(id);
    },
    hide: async (id) => {
      const b = assertReady();
      await b.hide(id);
    },
    close: async (id) => {
      clearTimer(id);
      openIds.delete(id);
      const b = getBackend();
      if (b) await b.close(id);
    },
    injectScript: async (id, code) => {
      const b = assertReady();
      await b.injectScript(id, code);
    },
    postMessage: async (id, payload) => {
      const b = assertReady();
      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
      await b.postMessage(id, serialized);
    },
    onMessage: (id, handler) => {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id)!.add(handler);
      if (enabled) ensureNativeSub();
      return () => {
        listeners.get(id)?.delete(handler);
      };
    },
  };

  return api;
}

export function installMultiWebViewGlue(): PureLukerMultiWebViewApi {
  const api = createMultiWebViewGlue();
  const g = globalThis as any;
  if (!g.__HOST_BRIDGE__ || typeof g.__HOST_BRIDGE__ !== "object") {
    g.__HOST_BRIDGE__ = { version: 1, transport: "host-native" };
  }
  g.__HOST_BRIDGE__.webview = api;
  return api;
}
