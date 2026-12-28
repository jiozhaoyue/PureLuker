import { tLocale } from './i18n.js';

export const HOST_ANCHOR_ID = 'pureluker_host_anchor';
export const HOST_PANEL_ID = 'pureluker_host_control_center';

export type HostEngineId = 'luker' | 'sillytavern';

export interface HostControlCenterOptions {
  getActiveEngine: () => HostEngineId;
  switchEngine: (next: HostEngineId, onProgress?: (pct: number, msg: string) => void) => Promise<void>;
  onMountBackendTab?: (container: HTMLElement) => void;
  openSettingsPage?: () => void;
  getDiagnosticsSummary?: () => string;
}

const ANCHOR_STYLE_ID = 'pureluker_host_anchor_style';

function installAnchorStyle(): void {
  if (document.getElementById(ANCHOR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ANCHOR_STYLE_ID;
  style.textContent = `
    #${HOST_ANCHOR_ID} {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      user-select: none;
      padding: 4px 8px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      color: #e6edf3;
      background: rgba(31, 111, 235, 0.22);
      border: 1px solid rgba(88, 166, 255, 0.45);
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    #${HOST_ANCHOR_ID}:hover {
      background: rgba(31, 111, 235, 0.38);
      border-color: rgba(88, 166, 255, 0.8);
    }
    #${HOST_ANCHOR_ID}[data-fallback="true"] {
      position: fixed;
      right: 14px;
      bottom: 14px;
      z-index: 2147483000;
      background: rgba(13, 17, 23, 0.92);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

export function installHostControlCenter(opts: HostControlCenterOptions): {
  anchor: HTMLElement;
  open: (tab?: 'engine' | 'backend' | 'security' | 'diagnostics') => void;
  close: () => void;
} | null {
  if (typeof document === 'undefined') return null;
  installAnchorStyle();

  // Enforce Single Host Anchor invariant: remove any duplicate anchor before mounting
  const existing = document.getElementById(HOST_ANCHOR_ID);
  if (existing) existing.remove();
  const existingPanel = document.getElementById(HOST_PANEL_ID);
  if (existingPanel) existingPanel.remove();

  const anchor = document.createElement('button');
  anchor.id = HOST_ANCHOR_ID;
  anchor.type = 'button';
  anchor.setAttribute('data-pureluker-host-root', 'true');
  anchor.setAttribute('aria-label', tLocale('打开 PureLuker 宿主控制中心', 'Open PureLuker Host Control Center'));

  const refreshBadge = () => {
    const active = opts.getActiveEngine();
    anchor.textContent = active === 'sillytavern' ? 'PL · ST' : 'PL · Luker';
    anchor.title = tLocale(
      `PureLuker 宿主控制中心（当前内核：${active === 'sillytavern' ? 'SillyTavern' : 'Luker'}）`,
      `PureLuker Host Control Center (Active Engine: ${active === 'sillytavern' ? 'SillyTavern' : 'Luker'})`,
    );
  };
  refreshBadge();

  const mountAnchor = () => {
    const topBar = document.getElementById('top-settings-holder');
    if (topBar && topBar.isConnected) {
      anchor.removeAttribute('data-fallback');
      if (anchor.parentElement !== topBar) {
        topBar.appendChild(anchor);
      }
      return true;
    }
    anchor.setAttribute('data-fallback', 'true');
    const hostParent = document.body || document.documentElement;
    if (hostParent && anchor.parentElement !== hostParent) {
      hostParent.appendChild(anchor);
    }
    return false;
  };

  // Shadow DOM host panel (mounted lazily on first open, kept inside anchor's shadow-isolated container)
  const panelHost = document.createElement('div');
  panelHost.id = HOST_PANEL_ID;
  panelHost.style.cssText = 'position:fixed;inset:0;z-index:2147483645;display:none;';
  const shadow = panelHost.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #e6edf3; }
      .backdrop {
        position: fixed; inset: 0; background: rgba(6, 10, 16, 0.78);
        backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: 16px;
      }
      .drawer {
        width: 100%; max-width: 560px; max-height: 86vh; display: flex; flex-direction: column;
        background: #0d1117; border: 1px solid #30363d; border-radius: 12px;
        box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); overflow: hidden;
      }
      .hdr {
        display: flex; align-items: center; justify-content: space-between;
        padding: 14px 18px; border-bottom: 1px solid #21262d; background: #161b22;
      }
      .title { font-size: 15px; font-weight: 600; color: #f0f6fc; }
      .close-btn {
        background: transparent; border: 1px solid #30363d; color: #c9d1d9;
        border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 12px;
      }
      .tabs {
        display: flex; gap: 4px; padding: 8px 14px; background: #161b22; border-bottom: 1px solid #21262d;
      }
      .tab {
        padding: 6px 12px; border-radius: 6px; border: 1px solid transparent;
        background: transparent; color: #8b949e; cursor: pointer; font-size: 12px; font-weight: 500;
      }
      .tab.active {
        background: rgba(31, 111, 235, 0.22); border-color: rgba(88, 166, 255, 0.5); color: #f0f6fc;
      }
      .body { padding: 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; font-size: 13px; }
      .card {
        background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 12px 14px;
        display: flex; flex-direction: column; gap: 8px;
      }
      .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .muted { color: #8b949e; font-size: 12px; line-height: 1.5; }
      .btn {
        background: #21262d; border: 1px solid #30363d; color: #f0f6fc;
        border-radius: 6px; padding: 7px 14px; cursor: pointer; font-size: 12px; font-weight: 600;
      }
      .btn.primary { background: #1f6feb; border-color: #388bfd; }
      .btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .status { font-size: 12px; color: #79c0ff; min-height: 18px; }
      .hidden { display: none !important; }
      pre {
        margin: 0; padding: 10px; background: #010409; border: 1px solid #21262d;
        border-radius: 6px; font-size: 11px; color: #c9d1d9; overflow-x: auto; white-space: pre-wrap;
      }
    </style>
    <div class="backdrop" id="pl_cc_backdrop">
      <div class="drawer" role="dialog" aria-modal="true">
        <div class="hdr">
          <div class="title">${tLocale('PureLuker 宿主控制中心', 'PureLuker Host Control Center')}</div>
          <button class="close-btn" id="pl_cc_close" type="button">${tLocale('关闭', 'Close')}</button>
        </div>
        <div class="tabs">
          <button class="tab active" data-tab="engine" type="button">${tLocale('引擎内核', 'Engine')}</button>
          <button class="tab" data-tab="backend" type="button">${tLocale('后端与连接', 'Backend')}</button>
          <button class="tab" data-tab="security" type="button">${tLocale('安全与隐私', 'Security')}</button>
          <button class="tab" data-tab="diagnostics" type="button">${tLocale('诊断与维护', 'Diagnostics')}</button>
        </div>
        <div class="body">
          <div id="pl_tab_engine">
            <div class="card">
              <div class="row">
                <strong>${tLocale('当前激活内核', 'Active Engine')}</strong>
                <span id="pl_cc_active_engine" style="color:#6ee7b7;font-weight:600;"></span>
              </div>
              <div class="muted">${tLocale(
                '聊天记录、角色卡、世界书、预设与加密保险库在双核间原地共享；config.yaml 与扩展配置自动按引擎分槽隔离。',
                'Chats, characters, lorebooks, presets, and Vault are shared in place; config.yaml and extension states are isolated per engine slot.',
              )}</div>
              <div class="row" style="margin-top:4px;">
                <button class="btn primary" id="pl_btn_luker" type="button">${tLocale('切换到 Luker', 'Switch to Luker')}</button>
                <button class="btn" id="pl_btn_st" type="button">${tLocale('切换到 SillyTavern', 'Switch to SillyTavern')}</button>
              </div>
              <div class="status" id="pl_cc_switch_status"></div>
            </div>
          </div>
          <div id="pl_tab_backend" class="hidden">
            <div class="card" id="pl_cc_backend_slot">
              <div class="muted">${tLocale('统一管理纯前端 VFS 后端、任意远端 ST/Luker 后端与外部代理连接。', 'Manage local VFS backend, remote ST/Luker servers, and external proxies.')}</div>
            </div>
          </div>
          <div id="pl_tab_security" class="hidden">
            <div class="card">
              <div class="row">
                <strong>${tLocale('完整宿主设置与安全中心', 'Full Host Security & Settings')}</strong>
                <button class="btn primary" id="pl_btn_open_settings" type="button">${tLocale('打开宿主页', 'Open Host Settings')}</button>
              </div>
              <div class="muted">${tLocale(
                '包含本地 WebCrypto AES-GCM 加密保险库、本地多用户、LAN 白名单与出站域名授权。',
                'Includes local WebCrypto AES-GCM Vault, multi-user workspaces, LAN allowlist, and outbound host authorization.',
              )}</div>
            </div>
          </div>
          <div id="pl_tab_diagnostics" class="hidden">
            <div class="card">
              <strong>${tLocale('运行时诊断快照', 'Runtime Diagnostics')}</strong>
              <pre id="pl_cc_diag_pre"></pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const setTab = (tab: 'engine' | 'backend' | 'security' | 'diagnostics') => {
    shadow.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    for (const id of ['engine', 'backend', 'security', 'diagnostics'] as const) {
      shadow.getElementById(`pl_tab_${id}`)?.classList.toggle('hidden', id !== tab);
    }
    if (tab === 'diagnostics') {
      const pre = shadow.getElementById('pl_cc_diag_pre');
      if (pre) {
        pre.textContent = opts.getDiagnosticsSummary?.() || `activeEngine=${opts.getActiveEngine()}\nanchor=#${HOST_ANCHOR_ID}`;
      }
    }
  };

  const refreshEngineUi = () => {
    const active = opts.getActiveEngine();
    const label = shadow.getElementById('pl_cc_active_engine');
    if (label) label.textContent = active === 'sillytavern' ? 'SillyTavern' : 'Luker';
    const bLuker = shadow.getElementById('pl_btn_luker') as HTMLButtonElement | null;
    const bSt = shadow.getElementById('pl_btn_st') as HTMLButtonElement | null;
    if (bLuker) bLuker.disabled = active === 'luker';
    if (bSt) bSt.disabled = active === 'sillytavern';
    refreshBadge();
  };

  let backendMounted = false;
  const open = (tab: 'engine' | 'backend' | 'security' | 'diagnostics' = 'engine') => {
    if (!panelHost.isConnected) {
      (document.body || document.documentElement).appendChild(panelHost);
    }
    if (!backendMounted && opts.onMountBackendTab) {
      const slot = shadow.getElementById('pl_cc_backend_slot');
      if (slot) {
        opts.onMountBackendTab(slot);
        backendMounted = true;
      }
    }
    refreshEngineUi();
    setTab(tab);
    panelHost.style.display = 'block';
  };

  const close = () => {
    panelHost.style.display = 'none';
  };

  anchor.addEventListener('click', () => open('engine'));
  shadow.getElementById('pl_cc_close')?.addEventListener('click', close);
  shadow.getElementById('pl_cc_backdrop')?.addEventListener('click', (ev) => {
    if (ev.target === shadow.getElementById('pl_cc_backdrop')) close();
  });
  shadow.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tab as 'engine' | 'backend' | 'security' | 'diagnostics';
      if (t) setTab(t);
    });
  });

  const handleSwitch = async (next: HostEngineId) => {
    const status = shadow.getElementById('pl_cc_switch_status');
    const bLuker = shadow.getElementById('pl_btn_luker') as HTMLButtonElement | null;
    const bSt = shadow.getElementById('pl_btn_st') as HTMLButtonElement | null;
    if (bLuker) bLuker.disabled = true;
    if (bSt) bSt.disabled = true;
    try {
      await opts.switchEngine(next, (pct, msg) => {
        if (status) status.textContent = `${Math.round(pct)}% · ${msg}`;
      });
    } catch (err) {
      if (status) status.textContent = `Switch failed: ${err instanceof Error ? err.message : String(err)}`;
      refreshEngineUi();
    }
  };

  shadow.getElementById('pl_btn_luker')?.addEventListener('click', () => void handleSwitch('luker'));
  shadow.getElementById('pl_btn_st')?.addEventListener('click', () => void handleSwitch('sillytavern'));
  shadow.getElementById('pl_btn_open_settings')?.addEventListener('click', () => {
    if (opts.openSettingsPage) opts.openSettingsPage();
    else window.open('./pureluker-settings.html', '_blank', 'noopener');
  });

  if (!mountAnchor()) {
    const obs = new MutationObserver(() => {
      if (mountAnchor()) obs.disconnect();
    });
    if (document.documentElement) {
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => obs.disconnect(), 15000);
    }
  }

  return { anchor, open, close };
}
