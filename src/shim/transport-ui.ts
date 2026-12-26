import type {
  BackendConnectionStatus,
  GenerationTransportMode,
  GenerationTransportSnapshot,
  GenerationTransportState,
} from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';
import type { NativeBackendClient } from './native-backend-client.js';
import type { HostSyncApi } from './host-sync.js';
import { tLocale } from './i18n.js';
import {
  detectActiveCorsTransport,
  getConfiguredProxy,
  installGlobalSmartFetch,
  setConfiguredProxy,
} from './smart-fetch.js';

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
      return tLocale('连接中…', 'Connecting…');
    case 'error':
      return `${tLocale('错误', 'Error')}: ${err || tLocale('连接失败', 'Connection failed')}`;
    default:
      return tLocale('未连接', 'Disconnected');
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
        <label class="pl-transport-label" for="pl_transport_mode">${tLocale('传输模式', 'Transport')}</label>
        <select id="pl_transport_mode" class="text_pole">
          <option value="frontend">${tLocale('纯前端直连 (IndexedDB + 标准 API)', 'Pure Frontend (IndexedDB + Standard API)')}</option>
          <option value="remote">${tLocale('远程代理 (PT/PL v1)', 'Remote Proxy (PT/PL v1)')}</option>
          <option value="native">${tLocale('原生后端直连 (ST / Luker)', 'Native Backend (ST / Luker)')}</option>
        </select>
        <button id="pl_config_toggle" class="menu_button" type="button" hidden>${tLocale('配置', 'Config')}</button>
        <a class="pl-transport-docs" href="./docs/" target="_blank" rel="noopener">${tLocale('文档', 'Docs')}</a>
      </div>
      <label class="pl-transport-row pl-transport-hint" style="cursor:pointer;">
        <input id="pl_multi_wv_toggle" type="checkbox" style="flex:0 0 auto;width:auto;" />
        <span>${tLocale('启用多 WebView 原语（默认关闭，按需启动并空闲自动释放）', 'Enable multi-WebView primitives (off by default, on-demand with idle cleanup)')}</span>
      </label>

      <form id="pl_remote_panel" class="pl-transport-panel" hidden>
        <label class="pl-transport-field" for="pl_remote_url">
          <span>URL</span>
          <input id="pl_remote_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-transport-field" for="pl_remote_key">
          <span>Key</span>
          <input id="pl_remote_key" class="text_pole" type="password" autocomplete="off" placeholder="${tLocale('远程代理访问密钥', 'Remote Proxy Access Key')}" />
        </label>
        <div class="pl-transport-row">
          <button id="pl_remote_connect" class="menu_button" type="submit">${tLocale('连接代理', 'Connect Proxy')}</button>
          <span id="pl_remote_status" class="pl-transport-status" role="status" aria-live="polite">${tLocale('未连接', 'Disconnected')}</span>
        </div>
      </form>

      <form id="pl_native_panel" class="pl-transport-panel" hidden>
        <label class="pl-transport-field" for="pl_native_url">
          <span>URL</span>
          <input id="pl_native_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-transport-field" for="pl_native_token">
          <span>Token</span>
          <input id="pl_native_token" class="text_pole" type="password" autocomplete="off" placeholder="${tLocale('可选 Bearer Token', 'Optional Bearer Token')}" />
        </label>
        <div class="pl-transport-row">
          <button id="pl_native_connect" class="menu_button" type="submit">${tLocale('连接后端', 'Connect Backend')}</button>
          <span id="pl_native_status" class="pl-transport-status" role="status" aria-live="polite">${tLocale('未连接', 'Disconnected')}</span>
        </div>
        <div class="pl-transport-hint">${tLocale('将 API 请求直接转发至运行中的 SillyTavern / Luker 后端（需允许 CORS）。', 'Forward API requests directly to a running SillyTavern / Luker backend (CORS required).')}</div>
      </form>

      <div class="pl-transport-panel" id="pl_sync_panel">
        <div class="pl-transport-row">
          <span class="pl-transport-label">${tLocale('跨域代理 / 宿主桥', 'CORS Proxy / Bridge')}</span>
          <span id="pl_cors_status" class="pl-transport-status" role="status" aria-live="polite"></span>
        </div>
        <div class="pl-transport-row">
          <input id="pl_cors_proxy_url" class="text_pole" type="url" inputmode="url" autocomplete="off" style="flex:1 1 180px;min-width:140px;" placeholder="${tLocale('无状态 CORS 代理 URL (如 http://127.0.0.1:8787)', 'Stateless CORS Proxy URL (e.g. http://127.0.0.1:8787)')}" />
          <input id="pl_cors_proxy_key" class="text_pole" type="password" autocomplete="off" style="flex:0 1 130px;min-width:90px;" placeholder="${tLocale('可选密钥', 'Optional Key')}" />
          <button id="pl_cors_save" class="menu_button" type="button">${tLocale('保存代理', 'Save Proxy')}</button>
          <button id="pl_cors_clear" class="menu_button" type="button">${tLocale('清除', 'Clear')}</button>
        </div>
        <div class="pl-transport-row">
          <span class="pl-transport-label">${tLocale('数据快照 / 宿主同步', 'Snapshot / Host Sync')}</span>
          <button id="pl_sync_export" class="menu_button" type="button">${tLocale('导出快照', 'Export')}</button>
          <button id="pl_sync_import_btn" class="menu_button" type="button">${tLocale('导入快照', 'Import')}</button>
          <input id="pl_sync_import_file" type="file" accept="application/json,.json" hidden />
          <button id="pl_sync_pull" class="menu_button" type="button">${tLocale('同源拉取', 'Pull Host')}</button>
          <button id="pl_sync_push" class="menu_button" type="button">${tLocale('同源回灌', 'Push Host')}</button>
          <button id="pl_host_toggle" class="menu_button" type="button">${tLocale('切换宿主/纯前端', 'Switch Mode')}</button>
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

    const corsStatus = section.querySelector<HTMLElement>('#pl_cors_status')!;
    const corsProxyUrl = section.querySelector<HTMLInputElement>('#pl_cors_proxy_url')!;
    const corsProxyKey = section.querySelector<HTMLInputElement>('#pl_cors_proxy_key')!;
    const corsSaveBtn = section.querySelector<HTMLButtonElement>('#pl_cors_save')!;
    const corsClearBtn = section.querySelector<HTMLButtonElement>('#pl_cors_clear')!;

    const refreshCorsBadge = () => {
      const info = detectActiveCorsTransport();
      corsStatus.dataset.status = info.cors ? 'connected' : 'disconnected';
      corsStatus.textContent = info.cors
        ? `${tLocale('跨域就绪', 'CORS Ready')}: ${info.transport}`
        : `${tLocale('仅直连', 'Direct Fetch Only')} (${info.transport})`;
    };
    const savedProxy = getConfiguredProxy();
    corsProxyUrl.value = savedProxy.proxyUrl;
    corsProxyKey.value = savedProxy.proxyKey;
    refreshCorsBadge();

    corsSaveBtn.addEventListener('click', () => {
      setConfiguredProxy(corsProxyUrl.value, corsProxyKey.value);
      installGlobalSmartFetch();
      refreshCorsBadge();
    });
    corsClearBtn.addEventListener('click', () => {
      corsProxyUrl.value = '';
      corsProxyKey.value = '';
      setConfiguredProxy('', '');
      installGlobalSmartFetch();
      refreshCorsBadge();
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
        `${tLocale('已连接', 'Connected')} (${snap.remote.protocol || 'v1'})`,
        snap.remote.error,
      );

      nativeConnect.disabled = snap.native.status === 'connecting';
      nativeStatus.dataset.status = snap.native.status;
      nativeStatus.textContent = renderStatus(
        snap.native.status,
        `${tLocale('已连接', 'Connected')} (${snap.native.version || 'compatible'})`,
        snap.native.error,
      );

      renderPanels(snap);
      refreshCorsBadge();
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
      if (!api) return setSyncStatus(tLocale('同步模块未就绪', 'Sync module not ready'), 'error');
      void api.exportSnapshot().then((snap) => {
        const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pureluker-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setSyncStatus(tLocale('已导出本地快照 JSON', 'Local snapshot JSON exported'), 'connected');
      }).catch((err: unknown) => setSyncStatus(`${tLocale('导出失败', 'Export failed')}: ${err instanceof Error ? err.message : String(err)}`, 'error'));
    });

    syncImportBtn.addEventListener('click', () => syncImportFile.click());
    syncImportFile.addEventListener('change', () => {
      const file = syncImportFile.files?.[0];
      const api = getHostApi()?.sync;
      if (!file || !api) return;
      void file.text()
        .then((raw) => api.importSnapshot(JSON.parse(raw)))
        .then((res) => setSyncStatus(tLocale(`已导入 ${res.imported} 条记录，刷新后生效`, `Imported ${res.imported} records; reload to apply`), 'connected'))
        .catch((err: unknown) => setSyncStatus(`${tLocale('导入失败', 'Import failed')}: ${err instanceof Error ? err.message : String(err)}`, 'error'))
        .finally(() => { syncImportFile.value = ''; });
    });

    syncPullBtn.addEventListener('click', () => {
      const api = getHostApi()?.sync;
      if (!api) return setSyncStatus(tLocale('同步模块未就绪', 'Sync module not ready'), 'error');
      setSyncStatus(tLocale('正在从同源宿主拉取…', 'Pulling from same-origin host…'));
      void api.pullFromHost()
        .then((res) => {
          const summary = tLocale(`设置${res.counts.settings}/角色${res.counts.characters}/世界书${res.counts.worldinfo}/预设${res.counts.presets}`, `settings:${res.counts.settings} chars:${res.counts.characters} wi:${res.counts.worldinfo} presets:${res.counts.presets}`);
          setSyncStatus(
            res.ok ? `${tLocale('已从', 'Pulled from')} ${res.hostKind}: ${summary}` : `${tLocale('部分拉取', 'Partial pull')} (${res.hostKind}): ${summary} (${res.errors.join('; ')})`,
            res.ok ? 'connected' : 'error',
          );
        })
        .catch((err: unknown) => setSyncStatus(`${tLocale('同源拉取失败', 'Host pull failed')}: ${err instanceof Error ? err.message : String(err)}`, 'error'));
    });

    syncPushBtn.addEventListener('click', () => {
      const api = getHostApi()?.sync;
      if (!api) return setSyncStatus(tLocale('同步模块未就绪', 'Sync module not ready'), 'error');
      setSyncStatus(tLocale('正在回灌至同源宿主…', 'Pushing to same-origin host…'));
      void api.pushToHost()
        .then((res) => {
          const summary = tLocale(`设置${res.counts.settings}/角色${res.counts.characters}/世界书${res.counts.worldinfo}/预设${res.counts.presets}`, `settings:${res.counts.settings} chars:${res.counts.characters} wi:${res.counts.worldinfo} presets:${res.counts.presets}`);
          setSyncStatus(
            res.ok ? `${tLocale('已回灌至', 'Pushed to')} ${res.hostKind}: ${summary}` : `${tLocale('部分回灌', 'Partial push')} (${res.hostKind}): ${summary} (${res.errors.join('; ')})`,
            res.ok ? 'connected' : 'error',
          );
        })
        .catch((err: unknown) => setSyncStatus(`${tLocale('同源回灌失败', 'Host push failed')}: ${err instanceof Error ? err.message : String(err)}`, 'error'));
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
