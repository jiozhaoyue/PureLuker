import type { GenerationTransportSnapshot, GenerationTransportState } from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';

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
      background: rgba(18, 20, 26, 0.72);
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
      width: 34px;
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

function renderStatusText(snap: GenerationTransportSnapshot): string {
  switch (snap.remote.status) {
    case 'connected':
      return `已连接 (${snap.remote.protocol || 'v1'})`;
    case 'connecting':
      return '连接中…';
    case 'error':
      return `错误: ${snap.remote.error || '连接失败'}`;
    default:
      return '未连接';
  }
}

export function installTransportUi(
  state: GenerationTransportState,
  client: RemoteBackendClient,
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
          <option value="frontend">纯前端 / AIStudioBridge</option>
          <option value="remote">远程后端代理 (PT/PL v1)</option>
        </select>
        <button id="pl_remote_toggle" class="menu_button" type="button" hidden>后端配置</button>
        <a class="pl-transport-docs" href="./docs/#unavailable-features" target="_blank" rel="noopener">Docs / 限制说明</a>
      </div>
      <form id="pl_remote_panel" class="pl-transport-panel" hidden>
        <label class="pl-transport-field" for="pl_remote_url">
          <span>URL</span>
          <input id="pl_remote_url" class="text_pole" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8000" />
        </label>
        <label class="pl-transport-field" for="pl_remote_key">
          <span>Key</span>
          <input id="pl_remote_key" class="text_pole" type="password" autocomplete="off" placeholder="Remote Backend Access Key" />
        </label>
        <div class="pl-transport-row">
          <button id="pl_remote_connect" class="menu_button" type="submit">连接</button>
          <span id="pl_remote_status" class="pl-transport-status" role="status" aria-live="polite">未连接</span>
        </div>
      </form>
    `;

    const modeSelect = section.querySelector<HTMLSelectElement>('#pl_transport_mode')!;
    const toggleBtn = section.querySelector<HTMLButtonElement>('#pl_remote_toggle')!;
    const panel = section.querySelector<HTMLFormElement>('#pl_remote_panel')!;
    const urlInput = section.querySelector<HTMLInputElement>('#pl_remote_url')!;
    const keyInput = section.querySelector<HTMLInputElement>('#pl_remote_key')!;
    const connectBtn = section.querySelector<HTMLButtonElement>('#pl_remote_connect')!;
    const statusEl = section.querySelector<HTMLElement>('#pl_remote_status')!;

    const syncConfig = () => state.updateRemoteConfig(urlInput.value, keyInput.value);

    modeSelect.addEventListener('change', () => {
      if (modeSelect.value === 'frontend' || modeSelect.value === 'remote') {
        state.setMode(modeSelect.value);
      }
    });
    toggleBtn.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
    });
    urlInput.addEventListener('input', syncConfig);
    keyInput.addEventListener('input', syncConfig);
    panel.addEventListener('submit', (e) => {
      e.preventDefault();
      syncConfig();
      void client.connect().catch(() => undefined);
    });

    unsubscribe = state.subscribe((snap) => {
      if (modeSelect.value !== snap.mode) modeSelect.value = snap.mode;
      if (urlInput.value !== snap.remote.url) urlInput.value = snap.remote.url;
      if (keyInput.value !== snap.remote.key) keyInput.value = snap.remote.key;
      const isRemote = snap.mode === 'remote';
      toggleBtn.hidden = !isRemote;
      if (!isRemote) panel.hidden = true;
      connectBtn.disabled = snap.remote.status === 'connecting';
      statusEl.dataset.status = snap.remote.status;
      statusEl.textContent = renderStatusText(snap);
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
