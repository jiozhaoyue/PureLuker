import type {
  BackendConnectionStatus,
  GenerationTransportMode,
  GenerationTransportSnapshot,
  GenerationTransportState,
} from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';
import type { NativeBackendClient } from './native-backend-client.js';
import type { HostSyncApi } from './host-sync.js';

const UI_ROOT_ID = 'pureluker_generation_transport';
const STYLE_ID = 'pureluker_generation_transport_style';
const ANCHOR_SELECTORS = ['#connection_profiles', '#chat_completion_source', '#main_api'];

function installStyle(): HTMLStyleElement {
  const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (existing) return existing;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #${UI_ROOT_ID} {
      margin: 6px 0 8px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(18, 20, 26, 0.78);
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 12px;
      color: #e6e8ee;
    }
    #${UI_ROOT_ID} .pl-transport-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    #${UI_ROOT_ID} .pl-transport-label {
      font-weight: 600;
      white-space: nowrap;
      color: #d4d8e2;
    }
    #${UI_ROOT_ID} select,
    #${UI_ROOT_ID} input {
      min-width: 0;
      flex: 1 1 140px;
    }
    #${UI_ROOT_ID} .pl-transport-panel {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-top: 6px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    #${UI_ROOT_ID} .pl-transport-field {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    #${UI_ROOT_ID} .pl-transport-field > span {
      width: 42px;
      color: #9aa3b2;
      flex-shrink: 0;
    }
    #${UI_ROOT_ID} .pl-transport-status {
      font-size: 11px;
      color: #9aa3b2;
    }
    #${UI_ROOT_ID} .pl-transport-status[data-status="connected"] {
      color: #4ade80;
    }
    #${UI_ROOT_ID} .pl-transport-status[data-status="error"] {
      color: #f87171;
    }
    #${UI_ROOT_ID} .pl-transport-hint {
      font-size: 11px;
      color: #9aa3b2;
      line-height: 1.45;
    }
    #${UI_ROOT_ID} .pl-transport-docs {
      margin-left: auto;
      font-size: 11px;
      color: #93c5fd;
      text-decoration: none;
    }
    #${UI_ROOT_ID} .pl-transport-docs:hover {
      text-decoration: underline;
    }
  `;
  document.head.appendChild(style);
  return style;
}

function findAnchor(): HTMLElement | null {
  for (const sel of ANCHOR_SELECTORS) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el?.parentElement) return el.parentElement;
  }
  return null;
}

function renderStatus(status: BackendConnectionStatus, okLabel: string, err: string | null): string {
  switch (status) {
    case 'connected':
      return okLabel;
    case 'connecting':
      return '连接中…';
    case 'error':
      return `错误: ${err || '连接失败'}`;
    default:
      return '未连接';
  }
}

function isMode(v: string): v is GenerationTransportMode {
  return v === 'frontend' || v === 'remote' || v === 'native';
}

export function installTransportUi(
  state: GenerationTransportState,
  remoteClient: RemoteBackendClient,
  nativeClient: NativeBackendClient,
): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  const style = installStyle();
  let root: HTMLElement | null = null;
  let unsubscribe: (() => void) | null = null;

  const unmount = () => {
    unsubscribe?.();
    unsubscribe = null;
    root?.remove();
    root = null;
  };

  const apply = () => {
    if (root && !root.isConnected) unmount();
    if (root) return;

    const anchor = findAnchor();
    if (!anchor) return;

    const section = document.createElement('section');
    section.id = UI_ROOT_ID;
    section.innerHTML = `
      <div class="pl-transport-row">
        <label class="pl-transport-label" for="pl_transport_mode">PureLuker 传输</label>
        <select id="pl_transport_mode" class="text_pole">
          <option value="frontend">纯前端直连 (IndexedDB + 标准 API)</option>
          <option value="remote">远程代理 (PT/PL v1)</option>
          <option value="native">原生后端直连 (ST / Luker)</option>
        </select>
        <button id="pl_config_toggle" class="menu_button" type="button" hidden>配置</button>
        <a class="pl-transport-docs" href="./docs/" target="_blank" rel="noopener">Docs</a>
      </div>
      <label class="pl-transport-row pl-transport-hint" style="cursor:pointer;">
        <input id="pl_multi_wv_toggle" type="checkbox" style="flex:0 0 auto;width:auto;" />
        <span>启用薄壳多 WebView 原语（默认关闭，零常驻内存，按需启动并空闲自动销毁）</span>
      </label>

      <form id="pl_remote_panel" class="pl-transport-panel" hidden>
        <label class="pl-transport-field" for="pl_remote_url">
          <span>URL</span>
          <input id="pl_remote_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-transport-field" for="pl_remote_key">
          <span>Key</span>
          <input id="pl_remote_key" class="text_pole" type="password" autocomplete="off" placeholder="Remote Proxy Access Key" />
        </label>
        <div class="pl-transport-row">
          <button id="pl_remote_connect" class="menu_button" type="submit">连接代理</button>
          <span id="pl_remote_status" class="pl-transport-status" role="status" aria-live="polite">未连接</span>
        </div>
      </form>

      <form id="pl_native_panel" class="pl-transport-panel" hidden>
        <label class="pl-transport-field" for="pl_native_url">
          <span>URL</span>
          <input id="pl_native_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-transport-field" for="pl_native_token">
          <span>Token</span>
          <input id="pl_native_token" class="text_pole" type="password" autocomplete="off" placeholder="可选 Bearer Token" />
        </label>
        <div class="pl-transport-row">
          <button id="pl_native_connect" class="menu_button" type="submit">连接后端</button>
          <span id="pl_native_status" class="pl-transport-status" role="status" aria-live="polite">未连接</span>
        </div>
        <div class="pl-transport-hint">将 API 请求直接转发至运行中的 SillyTavern / Luker / 兼容后端（需目标允许 CORS）。</div>
      </form>

      <div class="pl-transport-panel" id="pl_sync_panel">
        <div class="pl-transport-row">
          <span class="pl-transport-label">数据快照 / 宿主同步</span>
          <button id="pl_sync_export" class="menu_button" type="button">导出快照</button>
          <button id="pl_sync_import_btn" class="menu_button" type="button">导入快照</button>
          <input id="pl_sync_import_file" type="file" accept="application/json,.json" hidden />
          <button id="pl_sync_pull" class="menu_button" type="button">同源拉取</button>
          <button id="pl_sync_push" class="menu_button" type="button">同源回灌</button>
          <button id="pl_host_toggle" class="menu_button" type="button">切换宿主/纯前端</button>
        </div>
        <span id="pl_sync_status" class="pl-transport-status" role="status" aria-live="polite"></span>
      </div>
    `;

    const modeSelect = section.querySelector<HTMLSelectElement>('#pl_transport_mode')!;
    const multiWvToggle = section.querySelector<HTMLInputElement>('#pl_multi_wv_toggle');
    if (multiWvToggle) {
      const wvApi = (globalThis as any).__HOST_BRIDGE__?.webview;
      multiWvToggle.checked = Boolean(wvApi?.isEnabled?.());
      multiWvToggle.addEventListener('change', () => {
        void wvApi?.setEnabled?.(multiWvToggle.checked);
      });
    }
    const toggleBtn = section.querySelector<HTMLButtonElement>('#pl_config_toggle')!;
    const remotePanel = section.querySelector<HTMLFormElement>('#pl_remote_panel')!;
    const remoteUrl = section.querySelector<HTMLInputElement>('#pl_remote_url')!;
    const remoteKey = section.querySelector<HTMLInputElement>('#pl_remote_key')!;
    const remoteConnect = section.querySelector<HTMLButtonElement>('#pl_remote_connect')!;
    const remoteStatus = section.querySelector<HTMLElement>('#pl_remote_status')!;

    const nativePanel = section.querySelector<HTMLFormElement>('#pl_native_panel')!;
    const nativeUrl = section.querySelector<HTMLInputElement>('#pl_native_url')!;
    const nativeToken = section.querySelector<HTMLInputElement>('#pl_native_token')!;
    const nativeConnect = section.querySelector<HTMLButtonElement>('#pl_native_connect')!;
    const nativeStatus = section.querySelector<HTMLElement>('#pl_native_status')!;

    let panelExpanded = false;

    const syncRemote = () => state.updateRemoteConfig(remoteUrl.value, remoteKey.value);
    const syncNative = () => state.updateNativeConfig(nativeUrl.value, nativeToken.value);

    const renderPanels = (snap: GenerationTransportSnapshot) => {
      const needsPanel = snap.mode !== 'frontend';
      toggleBtn.hidden = !needsPanel;
      if (!needsPanel) panelExpanded = false;
      remotePanel.hidden = !(panelExpanded && snap.mode === 'remote');
      nativePanel.hidden = !(panelExpanded && snap.mode === 'native');
    };

    modeSelect.addEventListener('change', () => {
      if (isMode(modeSelect.value)) {
        panelExpanded = modeSelect.value !== 'frontend';
        state.setMode(modeSelect.value);
      }
    });
    toggleBtn.addEventListener('click', () => {
      panelExpanded = !panelExpanded;
      renderPanels(state.snapshot);
    });
    remoteUrl.addEventListener('input', syncRemote);
    remoteKey.addEventListener('input', syncRemote);
    remotePanel.addEventListener('submit', (e) => {
      e.preventDefault();
      syncRemote();
      void remoteClient.connect().catch(() => undefined);
    });
    nativeUrl.addEventListener('input', syncNative);
    nativeToken.addEventListener('input', syncNative);
    nativePanel.addEventListener('submit', (e) => {
      e.preventDefault();
      syncNative();
      void nativeClient.connect().catch(() => undefined);
    });

    unsubscribe = state.subscribe((snap) => {
      if (modeSelect.value !== snap.mode) modeSelect.value = snap.mode;
      if (remoteUrl.value !== snap.remote.url) remoteUrl.value = snap.remote.url;
      if (remoteKey.value !== snap.remote.key) remoteKey.value = snap.remote.key;
      if (nativeUrl.value !== snap.native.url) nativeUrl.value = snap.native.url;
      if (nativeToken.value !== snap.native.token) nativeToken.value = snap.native.token;

      remoteConnect.disabled = snap.remote.status === 'connecting';
      remoteStatus.dataset.status = snap.remote.status;
      remoteStatus.textContent = renderStatus(
        snap.remote.status,
        `已连接 (${snap.remote.protocol || 'v1'})`,
        snap.remote.error,
      );

      nativeConnect.disabled = snap.native.status === 'connecting';
      nativeStatus.dataset.status = snap.native.status;
      nativeStatus.textContent = renderStatus(
        snap.native.status,
        `已连接 (${snap.native.version || 'compatible'})`,
        snap.native.error,
      );

      renderPanels(snap);
    });

    const syncExportBtn = section.querySelector<HTMLButtonElement>('#pl_sync_export')!;
    const syncImportBtn = section.querySelector<HTMLButtonElement>('#pl_sync_import_btn')!;
    const syncImportFile = section.querySelector<HTMLInputElement>('#pl_sync_import_file')!;
    const syncPullBtn = section.querySelector<HTMLButtonElement>('#pl_sync_pull')!;
    const syncPushBtn = section.querySelector<HTMLButtonElement>('#pl_sync_push')!;
    const hostToggleBtn = section.querySelector<HTMLButtonElement>('#pl_host_toggle')!;
    const syncStatusEl = section.querySelector<HTMLElement>('#pl_sync_status')!;

    type HostGlobal = {
      toggle?: () => void;
      sync?: HostSyncApi;
    };
    const getHostApi = () => (globalThis as unknown as { __PURELUKER_HOST__?: HostGlobal }).__PURELUKER_HOST__;
    const setSyncStatus = (text: string, status: '' | 'connected' | 'error' = '') => {
      syncStatusEl.dataset.status = status;
      syncStatusEl.textContent = text;
    };

    syncExportBtn.addEventListener('click', () => {
      const api = getHostApi()?.sync;
      if (!api) return setSyncStatus('同步模块未就绪', 'error');
      void api.exportSnapshot().then((snap) => {
        const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pureluker-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setSyncStatus('已导出本地快照 JSON', 'connected');
      }).catch((err: unknown) => setSyncStatus(`导出失败: ${err instanceof Error ? err.message : String(err)}`, 'error'));
    });

    syncImportBtn.addEventListener('click', () => syncImportFile.click());
    syncImportFile.addEventListener('change', () => {
      const file = syncImportFile.files?.[0];
      const api = getHostApi()?.sync;
      if (!file || !api) return;
      void file.text()
        .then((raw) => api.importSnapshot(JSON.parse(raw)))
        .then((res) => setSyncStatus(`已导入 ${res.imported} 条记录，刷新后生效`, 'connected'))
        .catch((err: unknown) => setSyncStatus(`导入失败: ${err instanceof Error ? err.message : String(err)}`, 'error'))
        .finally(() => { syncImportFile.value = ''; });
    });

    syncPullBtn.addEventListener('click', () => {
      const api = getHostApi()?.sync;
      if (!api) return setSyncStatus('同步模块未就绪', 'error');
      setSyncStatus('正在从同源宿主拉取…');
      void api.pullFromHost()
        .then((res) => {
          const summary = `设置${res.counts.settings}/角色${res.counts.characters}/世界书${res.counts.worldinfo}/预设${res.counts.presets}`;
          setSyncStatus(
            res.ok ? `已从 ${res.hostKind} 拉取: ${summary}` : `部分拉取 (${res.hostKind}): ${summary}，错误: ${res.errors.join('; ')}`,
            res.ok ? 'connected' : 'error',
          );
        })
        .catch((err: unknown) => setSyncStatus(`同源拉取失败: ${err instanceof Error ? err.message : String(err)}`, 'error'));
    });

    syncPushBtn.addEventListener('click', () => {
      const api = getHostApi()?.sync;
      if (!api) return setSyncStatus('同步模块未就绪', 'error');
      setSyncStatus('正在回灌至同源宿主…');
      void api.pushToHost()
        .then((res) => {
          const summary = `设置${res.counts.settings}/角色${res.counts.characters}/世界书${res.counts.worldinfo}/预设${res.counts.presets}`;
          setSyncStatus(
            res.ok ? `已回灌至 ${res.hostKind}: ${summary}` : `部分回灌 (${res.hostKind}): ${summary}，错误: ${res.errors.join('; ')}`,
            res.ok ? 'connected' : 'error',
          );
        })
        .catch((err: unknown) => setSyncStatus(`同源回灌失败: ${err instanceof Error ? err.message : String(err)}`, 'error'));
    });

    hostToggleBtn.addEventListener('click', () => {
      getHostApi()?.toggle?.();
    });

    anchor.before(section);
    root = section;
  };

  const observer = new MutationObserver(apply);
  apply();
  observer.observe(document.documentElement, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    unmount();
    style.remove();
  };
}
