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

const UI_ROOT_ID = 'pureluker_runtime_settings';
const STYLE_ID = 'pureluker_runtime_settings_style';

function installStyle(): HTMLStyleElement {
  const existing = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (existing) return existing;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #${UI_ROOT_ID} .pl-us-form {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.22);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    #${UI_ROOT_ID} .pl-us-form[hidden] {
      display: none;
    }
    #${UI_ROOT_ID} .pl-us-inline {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    #${UI_ROOT_ID} .pl-us-field {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
    }
    #${UI_ROOT_ID} .pl-us-field > span {
      min-width: 52px;
      font-size: 12px;
      opacity: 0.85;
    }
    #${UI_ROOT_ID} .pl-us-field > input {
      flex: 1 1 auto;
      min-width: 0;
      margin: 0;
    }
    #${UI_ROOT_ID} .pl-us-status {
      font-size: 11px;
      opacity: 0.82;
    }
    #${UI_ROOT_ID} .pl-us-status[data-status="connected"] {
      color: #6ee7b7;
      opacity: 1;
    }
    #${UI_ROOT_ID} .pl-us-status[data-status="error"] {
      color: #fca5a5;
      opacity: 1;
    }
    #${UI_ROOT_ID} .pl-us-docs {
      margin-left: auto;
      font-size: 12px;
      text-decoration: underline;
      opacity: 0.85;
    }
  `;
  document.head.appendChild(style);
  return style;
}

function findMountTarget(): { parent: HTMLElement; afterNode: Element | null } | null {
  const endpointRow = document.getElementById('luker_endpoint_settings_row');
  const endpointCard = endpointRow?.closest('.luker-us-card');
  if (endpointCard?.parentElement) {
    return { parent: endpointCard.parentElement, afterNode: endpointCard };
  }
  const usContent = document.getElementById('user-settings-block-content');
  if (usContent) {
    const firstCard = usContent.querySelector('.luker-us-card');
    return { parent: firstCard?.parentElement || usContent, afterNode: firstCard || null };
  }
  const usBlock = document.getElementById('user-settings-block');
  if (usBlock) {
    return { parent: usBlock, afterNode: null };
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

function isSelectableMode(v: string): v is GenerationTransportMode {
  return v === 'frontend' || v === 'native';
}

export function installTransportUi(
  state: GenerationTransportState,
  _remoteClient: RemoteBackendClient,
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

    const target = findMountTarget();
    if (!target) return;

    const wvApi = (globalThis as any).__HOST_BRIDGE__?.webview;
    const hasWebViewBridge = Boolean(wvApi && typeof wvApi.setEnabled === 'function');

    const multiWvHtml = hasWebViewBridge
      ? `<label for="pl_multi_wv_toggle" class="checkbox_label luker-us-row" data-us-item data-us-keywords="webview multi host 多窗口">
        <span class="luker-us-row-text">
          <span class="luker-us-row-title">${tLocale('多 WebView 原语', 'Multi-WebView Primitives')}</span>
          <span class="luker-us-row-desc">${tLocale('默认关闭，按需启动并在空闲时自动释放。', 'Off by default; starts on demand with idle cleanup.')}</span>
        </span>
        <input id="pl_multi_wv_toggle" type="checkbox" class="luker-us-switch" />
      </label>`
      : '';

    const card = document.createElement('div');
    card.id = UI_ROOT_ID;
    card.className = 'luker-us-card';
    card.innerHTML = `
      <div class="pl-us-inline">
        <h5 class="luker-us-card-title" style="margin:0;">${tLocale('PureLuker 运行时与数据', 'PureLuker Runtime & Data')}</h5>
        <a class="pl-us-docs" href="./docs/" target="_blank" rel="noopener">${tLocale('文档', 'Docs')}</a>
      </div>

      <div class="luker-us-row luker-us-row--control" data-us-item data-us-keywords="backend runtime native server pureluker 后端 运行模式 原生后端">
        <div class="luker-us-row-text">
          <span class="luker-us-row-title">${tLocale('运行模式', 'Runtime Mode')}</span>
          <span class="luker-us-row-desc">${tLocale('切换本地纯前端存储或连接运行中的 Luker / SillyTavern 原生后端。', 'Switch between local browser storage or a running Luker / SillyTavern backend.')}</span>
        </div>
        <div class="luker-us-row-control pl-us-inline">
          <select id="pl_transport_mode" class="text_pole margin0 widthNatural">
            <option value="frontend">${tLocale('纯前端直连 (IndexedDB)', 'Pure Frontend (IndexedDB)')}</option>
            <option value="native">${tLocale('原生后端直连 (ST / Luker)', 'Native Backend (ST / Luker)')}</option>
          </select>
          <button id="pl_config_toggle" class="menu_button margin0" type="button" hidden>${tLocale('配置', 'Config')}</button>
        </div>
      </div>

      <form id="pl_native_panel" class="pl-us-form" hidden>
        <label class="pl-us-field" for="pl_native_url">
          <span>URL</span>
          <input id="pl_native_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-us-field" for="pl_native_token">
          <span>Token</span>
          <input id="pl_native_token" class="text_pole" type="password" autocomplete="off" placeholder="${tLocale('可选 Bearer Token', 'Optional Bearer Token')}" />
        </label>
        <div class="pl-us-inline">
          <button id="pl_native_connect" class="menu_button margin0" type="submit">${tLocale('连接后端', 'Connect Backend')}</button>
          <span id="pl_native_status" class="pl-us-status" role="status" aria-live="polite">${tLocale('未连接', 'Disconnected')}</span>
        </div>
      </form>

      ${multiWvHtml}

      <div class="luker-us-row" data-us-item data-us-keywords="cors proxy bridge 跨域 代理 宿主桥" style="flex-direction:column;align-items:stretch;">
        <div class="pl-us-inline">
          <span class="luker-us-row-title">${tLocale('跨域代理 / 宿主桥', 'CORS Proxy / Bridge')}</span>
          <span id="pl_cors_status" class="pl-us-status" role="status" aria-live="polite" style="margin-left:auto;"></span>
        </div>
        <form id="pl_cors_form" class="pl-us-inline" style="margin-top:6px;">
          <input id="pl_cors_proxy_url" class="text_pole margin0" type="url" inputmode="url" autocomplete="off" style="flex:1 1 180px;min-width:140px;" placeholder="${tLocale('无状态 CORS 代理 URL (如 http://127.0.0.1:8787)', 'Stateless CORS Proxy URL (e.g. http://127.0.0.1:8787)')}" />
          <input id="pl_cors_proxy_key" class="text_pole margin0" type="password" autocomplete="off" style="flex:0 1 130px;min-width:90px;" placeholder="${tLocale('可选密钥', 'Optional Key')}" />
          <button id="pl_cors_save" class="menu_button margin0" type="submit">${tLocale('保存', 'Save')}</button>
          <button id="pl_cors_clear" class="menu_button margin0" type="button">${tLocale('清除', 'Clear')}</button>
        </form>
      </div>

      <div class="luker-us-row" data-us-item data-us-keywords="snapshot export import sync host 快照 导出 导入 同步 宿主" style="flex-direction:column;align-items:stretch;">
        <div class="pl-us-inline">
          <span class="luker-us-row-title">${tLocale('数据快照 / 宿主同步', 'Snapshot / Host Sync')}</span>
        </div>
        <div class="pl-us-inline" style="margin-top:6px;">
          <button id="pl_sync_export" class="menu_button margin0" type="button">${tLocale('导出快照', 'Export')}</button>
          <button id="pl_sync_import_btn" class="menu_button margin0" type="button">${tLocale('导入快照', 'Import')}</button>
          <input id="pl_sync_import_file" type="file" accept="application/json,.json" hidden />
          <button id="pl_sync_pull" class="menu_button margin0" type="button">${tLocale('同源拉取', 'Pull Host')}</button>
          <button id="pl_sync_push" class="menu_button margin0" type="button">${tLocale('同源回灌', 'Push Host')}</button>
          <button id="pl_host_toggle" class="menu_button margin0" type="button">${tLocale('切换宿主/纯前端', 'Switch Mode')}</button>
        </div>
        <span id="pl_sync_status" class="pl-us-status" role="status" aria-live="polite" style="margin-top:4px;"></span>
      </div>
    `;

    const modeSelect = card.querySelector<HTMLSelectElement>('#pl_transport_mode')!;
    const multiWvToggle = card.querySelector<HTMLInputElement>('#pl_multi_wv_toggle');
    if (multiWvToggle && hasWebViewBridge) {
      multiWvToggle.checked = Boolean(wvApi.isEnabled?.());
      multiWvToggle.addEventListener('change', () => {
        void wvApi.setEnabled(multiWvToggle.checked);
      });
    }
    const toggleBtn = card.querySelector<HTMLButtonElement>('#pl_config_toggle')!;
    const nativePanel = card.querySelector<HTMLFormElement>('#pl_native_panel')!;
    const nativeUrl = card.querySelector<HTMLInputElement>('#pl_native_url')!;
    const nativeToken = card.querySelector<HTMLInputElement>('#pl_native_token')!;
    const nativeConnect = card.querySelector<HTMLButtonElement>('#pl_native_connect')!;
    const nativeStatus = card.querySelector<HTMLElement>('#pl_native_status')!;

    let panelExpanded = false;
    const syncNative = () => state.updateNativeConfig(nativeUrl.value, nativeToken.value);

    const renderPanels = (snap: GenerationTransportSnapshot) => {
      const needsPanel = snap.mode === 'native';
      toggleBtn.hidden = !needsPanel;
      if (!needsPanel) panelExpanded = false;
      nativePanel.hidden = !(panelExpanded && snap.mode === 'native');
    };

    modeSelect.addEventListener('change', () => {
      if (isSelectableMode(modeSelect.value)) {
        panelExpanded = modeSelect.value === 'native';
        state.setMode(modeSelect.value);
      }
    });
    toggleBtn.addEventListener('click', () => {
      panelExpanded = !panelExpanded;
      renderPanels(state.snapshot);
    });
    nativeUrl.addEventListener('input', syncNative);
    nativeToken.addEventListener('input', syncNative);
    nativePanel.addEventListener('submit', (e) => {
      e.preventDefault();
      syncNative();
      void nativeClient.connect().catch(() => undefined);
    });

    const corsForm = card.querySelector<HTMLFormElement>('#pl_cors_form')!;
    const corsStatus = card.querySelector<HTMLElement>('#pl_cors_status')!;
    const corsProxyUrl = card.querySelector<HTMLInputElement>('#pl_cors_proxy_url')!;
    const corsProxyKey = card.querySelector<HTMLInputElement>('#pl_cors_proxy_key')!;
    const corsClearBtn = card.querySelector<HTMLButtonElement>('#pl_cors_clear')!;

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

    corsForm.addEventListener('submit', (e) => {
      e.preventDefault();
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
      const displayMode = snap.mode === 'native' ? 'native' : 'frontend';
      if (modeSelect.value !== displayMode) modeSelect.value = displayMode;
      if (nativeUrl.value !== snap.native.url) nativeUrl.value = snap.native.url;
      if (nativeToken.value !== snap.native.token) nativeToken.value = snap.native.token;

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

    const syncExportBtn = card.querySelector<HTMLButtonElement>('#pl_sync_export')!;
    const syncImportBtn = card.querySelector<HTMLButtonElement>('#pl_sync_import_btn')!;
    const syncImportFile = card.querySelector<HTMLInputElement>('#pl_sync_import_file')!;
    const syncPullBtn = card.querySelector<HTMLButtonElement>('#pl_sync_pull')!;
    const syncPushBtn = card.querySelector<HTMLButtonElement>('#pl_sync_push')!;
    const hostToggleBtn = card.querySelector<HTMLButtonElement>('#pl_host_toggle')!;
    const syncStatusEl = card.querySelector<HTMLElement>('#pl_sync_status')!;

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

    if (target.afterNode) {
      target.afterNode.after(card);
    } else {
      target.parent.appendChild(card);
    }
    root = card;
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
