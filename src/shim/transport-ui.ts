import type {
  BackendConnectionStatus,
  GenerationTransportMode,
  GenerationTransportSnapshot,
  GenerationTransportState,
} from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';
import type { NativeBackendClient } from './native-backend-client.js';
import type { BridgeClient } from './bridge-client.js';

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
  return v === 'frontend' || v === 'remote' || v === 'native' || v === 'bridge';
}

export function installTransportUi(
  state: GenerationTransportState,
  remoteClient: RemoteBackendClient,
  nativeClient: NativeBackendClient,
  bridgeClient: BridgeClient,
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
          <option value="frontend">纯前端直连 (IndexedDB + CORS)</option>
          <option value="remote">远程代理 (PT/PL v1)</option>
          <option value="native">原生后端直连 (ST / Luker)</option>
          <option value="bridge">通用伴生桥接 (__PURELUKER_BRIDGE__)</option>
        </select>
        <button id="pl_config_toggle" class="menu_button" type="button" hidden>配置</button>
        <a class="pl-transport-docs" href="./docs/" target="_blank" rel="noopener">Docs</a>
      </div>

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

      <div id="pl_bridge_panel" class="pl-transport-panel" hidden>
        <div class="pl-transport-row">
          <span id="pl_bridge_status" class="pl-transport-status" role="status" aria-live="polite">未检测到桥接</span>
          <button id="pl_bridge_refresh" class="menu_button" type="button">重新检测</button>
        </div>
        <div class="pl-transport-hint">任何可选油猴脚本/扩展只需挂载 <code>window.__PURELUKER_BRIDGE__</code> 即可提供免 CORS、跨标签中继或保活辅助。</div>
      </div>
    `;

    const modeSelect = section.querySelector<HTMLSelectElement>('#pl_transport_mode')!;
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

    const bridgePanel = section.querySelector<HTMLElement>('#pl_bridge_panel')!;
    const bridgeStatus = section.querySelector<HTMLElement>('#pl_bridge_status')!;
    const bridgeRefresh = section.querySelector<HTMLButtonElement>('#pl_bridge_refresh')!;

    let panelExpanded = false;

    const refreshBridgeStatus = () => {
      const info = bridgeClient.getBridgeInfo();
      bridgeStatus.dataset.status = info.connected ? 'connected' : 'disconnected';
      bridgeStatus.textContent = info.connected
        ? `已挂载: ${info.name} (${info.capabilities.join(', ')})`
        : '未检测到 window.__PURELUKER_BRIDGE__';
    };

    const syncRemote = () => state.updateRemoteConfig(remoteUrl.value, remoteKey.value);
    const syncNative = () => state.updateNativeConfig(nativeUrl.value, nativeToken.value);

    const renderPanels = (snap: GenerationTransportSnapshot) => {
      const needsPanel = snap.mode !== 'frontend';
      toggleBtn.hidden = !needsPanel;
      if (!needsPanel) panelExpanded = false;
      remotePanel.hidden = !(panelExpanded && snap.mode === 'remote');
      nativePanel.hidden = !(panelExpanded && snap.mode === 'native');
      bridgePanel.hidden = !(panelExpanded && snap.mode === 'bridge');
      if (snap.mode === 'bridge') refreshBridgeStatus();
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
    bridgeRefresh.addEventListener('click', refreshBridgeStatus);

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
