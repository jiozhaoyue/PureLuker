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
import { applyShellRuntimePreferences, getIdleAutoLockMinutes, setIdleAutoLockMinutes } from './shell-overlays.js';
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
  mountContainer?: HTMLElement,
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

    const target = mountContainer ? { parent: mountContainer, afterNode: null } : findMountTarget();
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

      <div id="pl_multiuser_row" class="luker-us-row" data-us-item data-us-keywords="multi user account login discreet safe mode 多用户 账号 登录 隐身 安全模式" style="flex-direction:column;align-items:stretch;">
        <div class="pl-us-inline" style="justify-content:space-between;">
          <span class="luker-us-row-title">${tLocale('本地多用户工作区与安全模式', 'Local Multi-User Workspaces & Safe Mode')}</span>
          <span id="pl_mu_status" class="pl-us-status"></span>
        </div>
        <div class="pl-us-inline" style="margin-top:6px;gap:10px;">
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
            <input id="pl_mu_enabled" type="checkbox" />
            <span>${tLocale('启用多用户登录界面', 'Enable Multi-User Login UI')}</span>
          </label>
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
            <input id="pl_mu_discreet" type="checkbox" />
            <span>${tLocale('隐身登录（隐藏用户列表）', 'Discreet Login')}</span>
          </label>
          <button id="pl_mu_save" class="menu_button margin0" type="button">${tLocale('保存并刷新', 'Save & Reload')}</button>
        </div>
        <div id="pl_safemode_bar" class="pl-us-inline" style="display:none;margin-top:6px;padding:6px 8px;border-radius:6px;background:rgba(158,106,3,0.18);border:1px solid rgba(242,204,96,0.35);">
          <span id="pl_safemode_label" style="font-size:12px;color:#f2cc60;flex:1;">${tLocale('检测到安全模式配置快照，可一键恢复扩展与自定义 CSS。', 'Safe Mode settings snapshot available to restore extensions & custom CSS.')}</span>
          <button id="pl_safemode_restore" class="menu_button margin0" type="button">${tLocale('一键恢复快照', 'Restore Snapshot')}</button>
        </div>
      </div>

      <div id="pl_vault_row" class="luker-us-row" data-us-item data-us-keywords="vault encrypt aes gcm passphrase lock 加密 保险库 口令 锁定" style="flex-direction:column;align-items:stretch;">
        <div class="pl-us-inline" style="justify-content:space-between;">
          <span class="luker-us-row-title">${tLocale('本地静态加密保险库（AES-GCM，默认关闭）', 'Local At-Rest Encryption Vault (AES-GCM, Default Off)')}</span>
          <span id="pl_vault_status" class="pl-us-status"></span>
        </div>
        <div id="pl_vault_enable_box" class="pl-us-inline" style="margin-top:6px;">
          <input id="pl_vault_pass" class="text_pole margin0" type="password" autocomplete="new-password" style="flex:1 1 130px;" placeholder="${tLocale('设置保险库口令（至少 4 位）', 'Set vault passphrase (min 4 chars)')}" />
          <input id="pl_vault_pass2" class="text_pole margin0" type="password" autocomplete="new-password" style="flex:1 1 130px;" placeholder="${tLocale('确认口令', 'Confirm passphrase')}" />
          <button id="pl_vault_enable_btn" class="menu_button margin0" type="button">${tLocale('启用加密', 'Enable Vault')}</button>
        </div>
        <div id="pl_vault_active_box" style="display:none;flex-direction:column;gap:6px;margin-top:6px;">
          <div class="pl-us-inline">
            <label for="pl_vault_idle" style="font-size:12px;">${tLocale('空闲自动锁定', 'Idle Auto-Lock')}</label>
            <select id="pl_vault_idle" class="text_pole margin0" style="width:auto;">
              <option value="0">${tLocale('关闭', 'Off')}</option>
              <option value="15">${tLocale('15 分钟', '15 min')}</option>
              <option value="30">${tLocale('30 分钟', '30 min')}</option>
              <option value="60">${tLocale('60 分钟', '60 min')}</option>
            </select>
            <button id="pl_vault_lock_now" class="menu_button margin0" type="button">${tLocale('立即锁定', 'Lock Now')}</button>
            <button id="pl_vault_disable_btn" class="menu_button margin0" type="button">${tLocale('解密回退明文', 'Disable Encryption')}</button>
          </div>
          <div class="pl-us-inline">
            <input id="pl_vault_cur_pass" class="text_pole margin0" type="password" autocomplete="current-password" style="flex:1 1 130px;" placeholder="${tLocale('当前口令（改密或解密回退时必填）', 'Current passphrase (required to rekey/disable)')}" />
            <input id="pl_vault_new_pass" class="text_pole margin0" type="password" autocomplete="new-password" style="flex:1 1 130px;" placeholder="${tLocale('新口令（毫秒级改密重封装）', 'New passphrase (instant re-wrap)')}" />
            <button id="pl_vault_rekey_btn" class="menu_button margin0" type="button">${tLocale('修改口令', 'Change Passphrase')}</button>
          </div>
        </div>
        <span id="pl_vault_msg" class="pl-us-status" style="margin-top:4px;font-size:11px;"></span>
      </div>

      <div id="pl_desktop_shell_row" class="luker-us-row" data-us-item data-us-keywords="desktop mobile shell port https ssl tls lan tray auth whitelist proxy 桌面 手机 壳 端口 证书 局域网 托盘 认证 白名单 代理" style="display:none;flex-direction:column;align-items:stretch;">
        <div class="pl-us-inline" style="justify-content:space-between;">
          <span class="luker-us-row-title">${tLocale('统一壳服务、HTTPS 与安全（桌面 / 手机）', 'Unified Shell Server, HTTPS & Security (Desktop / Mobile)')}</span>
          <span id="pl_ds_status" class="pl-us-status"></span>
        </div>
        <div id="pl_ds_urls" class="pl-us-inline" style="margin-top:6px;font-size:12px;gap:6px;flex-wrap:wrap;"></div>
        <form id="pl_ds_form" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
          <div class="pl-us-inline" style="gap:10px;">
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_enabled" type="checkbox" />
              <span>${tLocale('启用本地服务', 'Enable Local Server')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_lan" type="checkbox" />
              <span>${tLocale('局域网监听 (0.0.0.0)', 'LAN Listen (0.0.0.0)')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_https" type="checkbox" />
              <span>${tLocale('启用 HTTPS', 'Enable HTTPS')}</span>
            </label>
            <label id="pl_ds_tray_wrap" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_tray" type="checkbox" />
              <span>${tLocale('关闭最小化到托盘', 'Close to Tray')}</span>
            </label>
          </div>
          <div class="pl-us-inline">
            <label for="pl_ds_port" style="font-size:12px;">${tLocale('端口', 'Port')}</label>
            <input id="pl_ds_port" class="text_pole margin0" type="number" min="1" max="65535" style="width:92px;" />
            <label for="pl_ds_https_mode" style="font-size:12px;">${tLocale('HTTPS 证书', 'HTTPS Cert')}</label>
            <select id="pl_ds_https_mode" class="text_pole margin0" style="width:auto;min-width:150px;">
              <option value="self-signed">${tLocale('自动自签证书 (rcgen)', 'Auto Self-Signed (rcgen)')}</option>
              <option value="custom">${tLocale('自定义 PEM 证书', 'Custom PEM Cert/Key')}</option>
            </select>
          </div>
          <div id="pl_ds_custom_cert_box" class="pl-us-inline" style="display:none;">
            <input id="pl_ds_cert_path" class="text_pole margin0" type="text" style="flex:1 1 160px;" placeholder="${tLocale('证书路径 (.pem / .crt)', 'Cert path (.pem / .crt)')}" />
            <input id="pl_ds_key_path" class="text_pole margin0" type="text" style="flex:1 1 160px;" placeholder="${tLocale('私钥路径 (.key / .pem)', 'Key path (.key / .pem)')}" />
          </div>
          <div class="pl-us-inline" style="gap:10px;">
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_basic_auth" type="checkbox" />
              <span>${tLocale('启用 HTTP Basic 认证', 'HTTP Basic Auth')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_whitelist" type="checkbox" />
              <span>${tLocale('启用 IP 白名单', 'IP Whitelist')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_invalid_certs" type="checkbox" />
              <span>${tLocale('上游允许自签证书', 'Allow Invalid Upstream TLS')}</span>
            </label>
          </div>
          <div id="pl_ds_auth_box" class="pl-us-inline" style="display:none;">
            <input id="pl_ds_auth_user" class="text_pole margin0" type="text" autocomplete="off" style="flex:1 1 130px;" placeholder="${tLocale('Basic 认证用户名', 'Basic Auth Username')}" />
            <input id="pl_ds_auth_pass" class="text_pole margin0" type="password" autocomplete="off" style="flex:1 1 130px;" placeholder="${tLocale('Basic 认证密码', 'Basic Auth Password')}" />
          </div>
          <div id="pl_ds_wl_box" class="pl-us-inline" style="display:none;">
            <input id="pl_ds_wl_ips" class="text_pole margin0" type="text" style="flex:1 1 220px;" placeholder="${tLocale('允许 IP / 前缀，逗号分隔（如 127.0.0.1,192.168.1.）', 'Allowed IPs/prefixes (e.g. 127.0.0.1,192.168.1.)')}" />
          </div>
          <div class="pl-us-inline">
            <input id="pl_ds_upstream_proxy" class="text_pole margin0" type="text" style="flex:1 1 180px;" placeholder="${tLocale('上游代理 URL（可选，如 http://127.0.0.1:7897 或 socks5://...）', 'Upstream proxy URL (optional, http:// or socks5://)')}" />
            <label for="pl_ds_timeout" style="font-size:12px;">${tLocale('超时(秒)', 'Timeout(s)')}</label>
            <input id="pl_ds_timeout" class="text_pole margin0" type="number" min="10" max="600" style="width:76px;" />
          </div>
          <div class="pl-us-inline" style="gap:10px;">
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_cors_proxy" type="checkbox" />
              <span>${tLocale('局域网 CORS 反代 (/__pureluker_cors)', 'LAN CORS Proxy (/__pureluker_cors)')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_private_up" type="checkbox" />
              <span>${tLocale('允许反代内网目标', 'Allow Private Upstreams')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_wakelock" type="checkbox" />
              <span>${tLocale('防休眠保活 (WakeLock)', 'Keep-Alive WakeLock')}</span>
            </label>
          </div>
          <div class="pl-us-inline" style="gap:10px;">
            <label id="pl_ds_autostart_wrap" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_autostart" type="checkbox" />
              <span>${tLocale('开机自启', 'Launch at Login')}</span>
            </label>
            <label id="pl_ds_startmin_wrap" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_startmin" type="checkbox" />
              <span>${tLocale('启动最小化到托盘', 'Start Minimized')}</span>
            </label>
            <label id="pl_ds_extlink_wrap" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_extlink" type="checkbox" />
              <span>${tLocale('外链在系统浏览器打开', 'Open External Links in Browser')}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
              <input id="pl_ds_ep_guard" type="checkbox" />
              <span>${tLocale('出站端点白名单守卫', 'Outbound Endpoint Guard')}</span>
            </label>
          </div>
          <div id="pl_ds_ep_box" class="pl-us-inline" style="display:none;">
            <input id="pl_ds_ep_hosts" class="text_pole margin0" type="text" style="flex:1 1 220px;" placeholder="${tLocale('已授权出站域名，逗号分隔（如 api.openai.com, *.anthropic.com）', 'Allowed outbound hosts (e.g. api.openai.com, *.anthropic.com)')}" />
          </div>
          <div class="pl-us-inline">
            <label for="pl_ds_zoom" style="font-size:12px;">${tLocale('界面缩放', 'Zoom')}</label>
            <input id="pl_ds_zoom" class="text_pole margin0" type="number" step="0.05" min="0.5" max="2.0" style="width:76px;" />
            <input id="pl_ds_ua" class="text_pole margin0" type="text" style="flex:1 1 180px;" placeholder="${tLocale('自定义 User-Agent（可选，留空默认）', 'Custom User-Agent (optional)')}" />
          </div>
          <div class="pl-us-inline">
            <button id="pl_ds_save" class="menu_button margin0" type="submit">${tLocale('保存并热重启服务', 'Save & Hot-Restart')}</button>
            <button id="pl_ds_restart" class="menu_button margin0" type="button">${tLocale('重启服务', 'Restart Server')}</button>
            <button id="pl_ds_open_browser" class="menu_button margin0" type="button">${tLocale('在浏览器打开', 'Open in Browser')}</button>
            <button id="pl_ds_export_ca" class="menu_button margin0" type="button">${tLocale('导出 Root CA (.crt)', 'Export Root CA (.crt)')}</button>
            <button id="pl_ds_logs_toggle" class="menu_button margin0" type="button">${tLocale('访问日志', 'Shell Logs')}</button>
          </div>
          <span id="pl_ds_cert_hint" class="pl-us-status" style="font-size:11px;"></span>
          <div id="pl_ds_logs_drawer" style="display:none;flex-direction:column;gap:4px;margin-top:6px;">
            <div class="pl-us-inline" style="justify-content:space-between;">
              <span style="font-size:11px;opacity:0.8;">${tLocale('最近 200 条壳访问/错误日志', 'Recent 200 Shell Access/Error Logs')}</span>
              <div class="pl-us-inline" style="gap:4px;">
                <button id="pl_ds_logs_refresh" class="menu_button margin0" type="button" style="font-size:11px;">${tLocale('刷新', 'Refresh')}</button>
                <button id="pl_ds_logs_clear" class="menu_button margin0" type="button" style="font-size:11px;">${tLocale('清空', 'Clear')}</button>
              </div>
            </div>
            <pre id="pl_ds_logs_pre" style="margin:0;padding:8px;border-radius:6px;background:#0d1117;border:1px solid #30363d;color:#c9d1d9;font-size:11px;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-all;"></pre>
          </div>
        </form>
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


    // Multi-user & Safe Mode controls
    const muEnabled = card.querySelector<HTMLInputElement>('#pl_mu_enabled')!;
    const muDiscreet = card.querySelector<HTMLInputElement>('#pl_mu_discreet')!;
    const muSaveBtn = card.querySelector<HTMLButtonElement>('#pl_mu_save')!;
    const muStatus = card.querySelector<HTMLElement>('#pl_mu_status')!;
    const safeModeBar = card.querySelector<HTMLElement>('#pl_safemode_bar')!;
    const safeModeRestoreBtn = card.querySelector<HTMLButtonElement>('#pl_safemode_restore')!;

    void fetch('/api/pureluker/multi-user-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: any) => {
        if (!data) return;
        muEnabled.checked = Boolean(data.enableUserAccounts);
        muDiscreet.checked = Boolean(data.enableDiscreetLogin);
        muStatus.textContent = data.enableUserAccounts
          ? tLocale('多用户已开启', 'Multi-User Active')
          : tLocale('单用户模式', 'Single-User Mode');
        if (data.hasSafeModeBackup || (globalThis as any).__PURELUKER_SAFE_MODE__) {
          safeModeBar.style.display = 'flex';
        }
      })
      .catch(() => {});

    muSaveBtn.addEventListener('click', () => {
      muSaveBtn.disabled = true;
      muStatus.textContent = tLocale('正在保存…', 'Saving…');
      void fetch('/api/pureluker/multi-user-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enableUserAccounts: muEnabled.checked,
          enableDiscreetLogin: muDiscreet.checked,
        }),
      })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          muStatus.textContent = tLocale('已保存，正在刷新…', 'Saved, reloading…');
          setTimeout(() => location.reload(), 250);
        })
        .catch((err: unknown) => {
          muStatus.textContent = `${tLocale('保存失败', 'Failed')}: ${err instanceof Error ? err.message : String(err)}`;
          muSaveBtn.disabled = false;
        });
    });

    safeModeRestoreBtn.addEventListener('click', () => {
      safeModeRestoreBtn.disabled = true;
      void fetch('/api/pureluker/safe-mode/restore', { method: 'POST' })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          location.href = location.pathname;
        })
        .catch(() => {
          safeModeRestoreBtn.disabled = false;
        });
    });

    // Local AES-GCM Vault controls
    const vaultStatusEl = card.querySelector<HTMLElement>('#pl_vault_status')!;
    const vaultEnableBox = card.querySelector<HTMLElement>('#pl_vault_enable_box')!;
    const vaultActiveBox = card.querySelector<HTMLElement>('#pl_vault_active_box')!;
    const vaultPass = card.querySelector<HTMLInputElement>('#pl_vault_pass')!;
    const vaultPass2 = card.querySelector<HTMLInputElement>('#pl_vault_pass2')!;
    const vaultEnableBtn = card.querySelector<HTMLButtonElement>('#pl_vault_enable_btn')!;
    const vaultIdleSel = card.querySelector<HTMLSelectElement>('#pl_vault_idle')!;
    const vaultLockNowBtn = card.querySelector<HTMLButtonElement>('#pl_vault_lock_now')!;
    const vaultDisableBtn = card.querySelector<HTMLButtonElement>('#pl_vault_disable_btn')!;
    const vaultCurPass = card.querySelector<HTMLInputElement>('#pl_vault_cur_pass')!;
    const vaultNewPass = card.querySelector<HTMLInputElement>('#pl_vault_new_pass')!;
    const vaultRekeyBtn = card.querySelector<HTMLButtonElement>('#pl_vault_rekey_btn')!;
    const vaultMsg = card.querySelector<HTMLElement>('#pl_vault_msg')!;

    const getVfsHandle = async (): Promise<any> => {
      const b = await (globalThis as any).__PURELUKER_BACKEND__?.getBackend?.();
      return b?.vfs || null;
    };

    const refreshVaultUi = async () => {
      try {
        const vfsHandle = await getVfsHandle();
        const st = typeof vfsHandle?.getVaultStatus === 'function' ? vfsHandle.getVaultStatus() : 'disabled';
        if (st === 'unlocked') {
          vaultStatusEl.textContent = tLocale('已启用（当前已解锁）', 'Enabled (Unlocked)');
          vaultStatusEl.dataset.status = 'connected';
          vaultEnableBox.style.display = 'none';
          vaultActiveBox.style.display = 'flex';
          vaultIdleSel.value = String(getIdleAutoLockMinutes());
        } else {
          vaultStatusEl.textContent = tLocale('未启用（明文存储）', 'Disabled (Plaintext)');
          vaultStatusEl.dataset.status = '';
          vaultEnableBox.style.display = 'flex';
          vaultActiveBox.style.display = 'none';
        }
      } catch {}
    };
    void refreshVaultUi();

    vaultIdleSel.addEventListener('change', () => {
      setIdleAutoLockMinutes(Number(vaultIdleSel.value) || 0);
      vaultMsg.textContent = tLocale('空闲自动锁定设置已保存', 'Idle auto-lock updated');
    });

    vaultEnableBtn.addEventListener('click', () => {
      const p1 = vaultPass.value;
      const p2 = vaultPass2.value;
      if (p1.length < 4) {
        vaultMsg.textContent = tLocale('口令至少需要 4 个字符', 'Passphrase must be at least 4 characters');
        return;
      }
      if (p1 !== p2) {
        vaultMsg.textContent = tLocale('两次输入的口令不一致', 'Passphrases do not match');
        return;
      }
      vaultEnableBtn.disabled = true;
      vaultMsg.textContent = tLocale('正在加密本地 IndexedDB…', 'Encrypting local IndexedDB…');
      void getVfsHandle()
        .then((v) => v?.enableVault?.(p1))
        .then(() => {
          vaultPass.value = '';
          vaultPass2.value = '';
          vaultMsg.textContent = tLocale('已开启本地 AES-GCM 静态加密', 'Local AES-GCM encryption enabled');
          return refreshVaultUi();
        })
        .catch((err: unknown) => {
          vaultMsg.textContent = `${tLocale('启用失败', 'Enable failed')}: ${err instanceof Error ? err.message : String(err)}`;
        })
        .finally(() => { vaultEnableBtn.disabled = false; });
    });

    vaultLockNowBtn.addEventListener('click', () => {
      void getVfsHandle().then(async (v) => {
        await v?.lockVault?.();
        location.reload();
      });
    });

    vaultRekeyBtn.addEventListener('click', () => {
      const cp = vaultCurPass.value;
      const np = vaultNewPass.value;
      if (!cp) {
        vaultMsg.textContent = tLocale('请输入当前口令', 'Current passphrase is required');
        return;
      }
      if (np.length < 4) {
        vaultMsg.textContent = tLocale('新口令至少 4 位', 'New passphrase must be at least 4 chars');
        return;
      }
      vaultRekeyBtn.disabled = true;
      void getVfsHandle()
        .then((v) => v?.changeVaultPassphrase?.(cp, np))
        .then(() => {
          vaultCurPass.value = '';
          vaultNewPass.value = '';
          vaultMsg.textContent = tLocale('口令已重封装更新', 'Vault passphrase updated');
        })
        .catch((err: unknown) => {
          vaultMsg.textContent = `${tLocale('改密失败', 'Rekey failed')}: ${err instanceof Error ? err.message : String(err)}`;
        })
        .finally(() => { vaultRekeyBtn.disabled = false; });
    });

    vaultDisableBtn.addEventListener('click', () => {
      const cp = vaultCurPass.value;
      if (!cp) {
        vaultMsg.textContent = tLocale('请输入当前口令以确认解密回退', 'Enter current passphrase to disable encryption');
        return;
      }
      vaultDisableBtn.disabled = true;
      vaultMsg.textContent = tLocale('正在解密回退为明文存储…', 'Decrypting back to plaintext…');
      void getVfsHandle()
        .then((v) => v?.disableVault?.(cp))
        .then(() => {
          vaultCurPass.value = '';
          vaultMsg.textContent = tLocale('已关闭加密并恢复明文存储', 'Encryption disabled; restored plaintext');
          return refreshVaultUi();
        })
        .catch((err: unknown) => {
          vaultMsg.textContent = `${tLocale('关闭失败', 'Disable failed')}: ${err instanceof Error ? err.message : String(err)}`;
        })
        .finally(() => { vaultDisableBtn.disabled = false; });
    });

    const tauriInvoke =
      typeof (globalThis as any).__TAURI_INTERNALS__?.invoke === 'function'
        ? (globalThis as any).__TAURI_INTERNALS__.invoke.bind((globalThis as any).__TAURI_INTERNALS__)
        : typeof (globalThis as any).__TAURI__?.core?.invoke === 'function'
          ? (globalThis as any).__TAURI__.core.invoke.bind((globalThis as any).__TAURI__.core)
          : null;

    if (tauriInvoke) {
      const dsRow = card.querySelector<HTMLElement>('#pl_desktop_shell_row')!;
      const dsStatus = card.querySelector<HTMLElement>('#pl_ds_status')!;
      const dsUrls = card.querySelector<HTMLElement>('#pl_ds_urls')!;
      const dsForm = card.querySelector<HTMLFormElement>('#pl_ds_form')!;
      const dsEnabled = card.querySelector<HTMLInputElement>('#pl_ds_enabled')!;
      const dsLan = card.querySelector<HTMLInputElement>('#pl_ds_lan')!;
      const dsHttps = card.querySelector<HTMLInputElement>('#pl_ds_https')!;
      const dsTrayWrap = card.querySelector<HTMLElement>('#pl_ds_tray_wrap')!;
      const dsTray = card.querySelector<HTMLInputElement>('#pl_ds_tray')!;
      const dsPort = card.querySelector<HTMLInputElement>('#pl_ds_port')!;
      const dsHttpsMode = card.querySelector<HTMLSelectElement>('#pl_ds_https_mode')!;
      const dsCustomBox = card.querySelector<HTMLElement>('#pl_ds_custom_cert_box')!;
      const dsCertPath = card.querySelector<HTMLInputElement>('#pl_ds_cert_path')!;
      const dsKeyPath = card.querySelector<HTMLInputElement>('#pl_ds_key_path')!;
      const dsBasicAuth = card.querySelector<HTMLInputElement>('#pl_ds_basic_auth')!;
      const dsWhitelist = card.querySelector<HTMLInputElement>('#pl_ds_whitelist')!;
      const dsInvalidCerts = card.querySelector<HTMLInputElement>('#pl_ds_invalid_certs')!;
      const dsAuthBox = card.querySelector<HTMLElement>('#pl_ds_auth_box')!;
      const dsAuthUser = card.querySelector<HTMLInputElement>('#pl_ds_auth_user')!;
      const dsAuthPass = card.querySelector<HTMLInputElement>('#pl_ds_auth_pass')!;
      const dsWlBox = card.querySelector<HTMLElement>('#pl_ds_wl_box')!;
      const dsWlIps = card.querySelector<HTMLInputElement>('#pl_ds_wl_ips')!;
      const dsUpstreamProxy = card.querySelector<HTMLInputElement>('#pl_ds_upstream_proxy')!;
      const dsTimeout = card.querySelector<HTMLInputElement>('#pl_ds_timeout')!;
      const dsRestart = card.querySelector<HTMLButtonElement>('#pl_ds_restart')!;
      const dsOpenBrowser = card.querySelector<HTMLButtonElement>('#pl_ds_open_browser')!;
      const dsCertHint = card.querySelector<HTMLElement>('#pl_ds_cert_hint')!;
      const dsCorsProxy = card.querySelector<HTMLInputElement>('#pl_ds_cors_proxy')!;
      const dsPrivateUp = card.querySelector<HTMLInputElement>('#pl_ds_private_up')!;
      const dsWakeLock = card.querySelector<HTMLInputElement>('#pl_ds_wakelock')!;
      const dsAutoStartWrap = card.querySelector<HTMLElement>('#pl_ds_autostart_wrap')!;
      const dsAutoStart = card.querySelector<HTMLInputElement>('#pl_ds_autostart')!;
      const dsStartMinWrap = card.querySelector<HTMLElement>('#pl_ds_startmin_wrap')!;
      const dsStartMin = card.querySelector<HTMLInputElement>('#pl_ds_startmin')!;
      const dsExtLinkWrap = card.querySelector<HTMLElement>('#pl_ds_extlink_wrap')!;
      const dsExtLink = card.querySelector<HTMLInputElement>('#pl_ds_extlink')!;
      const dsEpGuard = card.querySelector<HTMLInputElement>('#pl_ds_ep_guard')!;
      const dsEpBox = card.querySelector<HTMLElement>('#pl_ds_ep_box')!;
      const dsEpHosts = card.querySelector<HTMLInputElement>('#pl_ds_ep_hosts')!;
      const dsZoom = card.querySelector<HTMLInputElement>('#pl_ds_zoom')!;
      const dsUa = card.querySelector<HTMLInputElement>('#pl_ds_ua')!;
      const dsExportCa = card.querySelector<HTMLButtonElement>('#pl_ds_export_ca')!;
      const dsLogsToggle = card.querySelector<HTMLButtonElement>('#pl_ds_logs_toggle')!;
      const dsLogsDrawer = card.querySelector<HTMLElement>('#pl_ds_logs_drawer')!;
      const dsLogsRefresh = card.querySelector<HTMLButtonElement>('#pl_ds_logs_refresh')!;
      const dsLogsClear = card.querySelector<HTMLButtonElement>('#pl_ds_logs_clear')!;
      const dsLogsPre = card.querySelector<HTMLElement>('#pl_ds_logs_pre')!;
      let currentLocalUrl = '';

      const syncCustomVisibility = () => {
        dsCustomBox.style.display = dsHttps.checked && dsHttpsMode.value === 'custom' ? 'flex' : 'none';
        dsAuthBox.style.display = dsBasicAuth.checked ? 'flex' : 'none';
        dsWlBox.style.display = dsWhitelist.checked ? 'flex' : 'none';
        dsEpBox.style.display = dsEpGuard.checked ? 'flex' : 'none';
      };
      dsHttps.addEventListener('change', syncCustomVisibility);
      dsHttpsMode.addEventListener('change', syncCustomVisibility);
      dsBasicAuth.addEventListener('change', syncCustomVisibility);
      dsWhitelist.addEventListener('change', syncCustomVisibility);
      dsEpGuard.addEventListener('change', syncCustomVisibility);

      const renderDesktopState = (snap: any) => {
        if (!snap?.unified && !snap?.desktop) return;
        dsRow.style.display = 'flex';
        dsTrayWrap.style.display = snap.desktop ? 'inline-flex' : 'none';
        dsAutoStartWrap.style.display = snap.desktop ? 'inline-flex' : 'none';
        dsStartMinWrap.style.display = snap.desktop ? 'inline-flex' : 'none';
        dsExtLinkWrap.style.display = snap.desktop ? 'inline-flex' : 'none';
        dsOpenBrowser.style.display = snap.desktop ? '' : 'none';
        const cfg = snap.config || {};
        const st = snap.status || {};
        dsEnabled.checked = Boolean(cfg.server_enabled);
        dsLan.checked = Boolean(cfg.listen_lan);
        dsHttps.checked = Boolean(cfg.https_enabled);
        dsTray.checked = Boolean(cfg.close_to_tray);
        dsPort.value = String(cfg.port || 8080);
        dsHttpsMode.value = cfg.https_mode === 'custom' ? 'custom' : 'self-signed';
        dsCertPath.value = String(cfg.ssl_cert_path || '');
        dsKeyPath.value = String(cfg.ssl_key_path || '');
        dsBasicAuth.checked = Boolean(cfg.basic_auth_enabled);
        dsAuthUser.value = String(cfg.basic_auth_username || '');
        dsAuthPass.value = String(cfg.basic_auth_password || '');
        dsWhitelist.checked = Boolean(cfg.whitelist_enabled);
        dsWlIps.value = Array.isArray(cfg.whitelist_ips) ? cfg.whitelist_ips.join(', ') : '127.0.0.1, ::1';
        dsInvalidCerts.checked = Boolean(cfg.accept_invalid_certs);
        dsUpstreamProxy.value = String(cfg.upstream_proxy_url || '');
        dsTimeout.value = String(cfg.request_timeout_secs || 120);
        dsCorsProxy.checked = Boolean(cfg.lan_cors_proxy_enabled);
        dsPrivateUp.checked = Boolean(cfg.allow_private_upstream);
        dsWakeLock.checked = Boolean(cfg.wake_lock_enabled);
        dsAutoStart.checked = Boolean(cfg.auto_start);
        dsStartMin.checked = Boolean(cfg.start_minimized);
        dsExtLink.checked = Boolean(cfg.open_external_links_in_browser ?? true);
        dsEpGuard.checked = Boolean(cfg.endpoint_guard_enabled);
        dsEpHosts.value = Array.isArray(cfg.allowed_outbound_hosts) ? cfg.allowed_outbound_hosts.join(', ') : '';
        dsZoom.value = String(cfg.webview_zoom || 1.0);
        dsUa.value = String(cfg.custom_user_agent || '');
        applyShellRuntimePreferences(snap, tauriInvoke);
        syncCustomVisibility();

        currentLocalUrl = st.local_url || '';
        dsOpenBrowser.disabled = !currentLocalUrl;

        if (st.last_error) {
          dsStatus.textContent = `${tLocale('启动失败', 'Failed')}: ${st.last_error}`;
          dsStatus.className = 'pl-us-status pl-err';
        } else if (st.running) {
          const proto = st.https ? 'HTTPS' : 'HTTP';
          const probed = st.active_port && st.requested_port && st.active_port !== st.requested_port
            ? tLocale(`（原端口 ${st.requested_port} 占用，已顺延）`, ` (probed from ${st.requested_port})`)
            : '';
          dsStatus.textContent = `${proto} ${tLocale('运行中', 'Running')} :${st.active_port}${probed}`;
          dsStatus.className = 'pl-us-status pl-ok';
        } else {
          dsStatus.textContent = tLocale('本地服务已停用（仅 WebView 内置源）', 'Local server disabled (WebView only)');
          dsStatus.className = 'pl-us-status';
        }

        const urls: string[] = [];
        if (st.local_url) urls.push(st.local_url);
        if (Array.isArray(st.lan_urls)) {
          for (const u of st.lan_urls) {
            if (u && !urls.includes(u)) urls.push(u);
          }
        }
        dsUrls.innerHTML = '';
        for (const u of urls) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'menu_button margin0';
          btn.style.fontSize = '11px';
          btn.textContent = `${u} 📋`;
          btn.title = tLocale('点击复制地址', 'Click to copy URL');
          btn.addEventListener('click', () => {
            void navigator.clipboard?.writeText(u);
            dsCertHint.textContent = `${tLocale('已复制', 'Copied')}: ${u}`;
          });
          dsUrls.appendChild(btn);
        }

        const hints: string[] = [];
        if (snap.portable_mode) hints.push(tLocale('便携模式', 'Portable Mode'));
        if (snap.config_dir) hints.push(`${tLocale('配置目录', 'Config Dir')}: ${snap.config_dir}`);
        if (st.cert_path) hints.push(`${tLocale('证书', 'Cert')}: ${st.cert_path}`);
        dsCertHint.textContent = hints.join(' · ');
      };

      void tauriInvoke('desktop_shell_get_state')
        .then(renderDesktopState)
        .catch(() => {});

      dsForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const portNum = Math.max(1, Math.min(65535, Number(dsPort.value) || 8080));
        dsStatus.textContent = tLocale('正在保存并热重启服务…', 'Saving & restarting…');
        void tauriInvoke('desktop_shell_update_config', {
          config: {
            server_enabled: dsEnabled.checked,
            port: portNum,
            listen_lan: dsLan.checked,
            https_enabled: dsHttps.checked,
            https_mode: dsHttpsMode.value,
            ssl_cert_path: dsCertPath.value.trim(),
            ssl_key_path: dsKeyPath.value.trim(),
            basic_auth_enabled: dsBasicAuth.checked,
            basic_auth_username: dsAuthUser.value.trim(),
            basic_auth_password: dsAuthPass.value,
            whitelist_enabled: dsWhitelist.checked,
            whitelist_ips: dsWlIps.value.split(',').map((x) => x.trim()).filter(Boolean),
            upstream_proxy_url: dsUpstreamProxy.value.trim(),
            accept_invalid_certs: dsInvalidCerts.checked,
            request_timeout_secs: Math.max(10, Math.min(600, Number(dsTimeout.value) || 120)),
            close_to_tray: dsTray.checked,
            lan_cors_proxy_enabled: dsCorsProxy.checked,
            allow_private_upstream: dsPrivateUp.checked,
            wake_lock_enabled: dsWakeLock.checked,
            auto_start: dsAutoStart.checked,
            start_minimized: dsStartMin.checked,
            open_external_links_in_browser: dsExtLink.checked,
            endpoint_guard_enabled: dsEpGuard.checked,
            allowed_outbound_hosts: dsEpHosts.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
            webview_zoom: Math.max(0.5, Math.min(2.0, Number(dsZoom.value) || 1.0)),
            custom_user_agent: dsUa.value.trim(),
          },
        })
          .then(renderDesktopState)
          .catch((err: unknown) => {
            dsStatus.textContent = `${tLocale('保存失败', 'Save failed')}: ${err instanceof Error ? err.message : String(err)}`;
            dsStatus.className = 'pl-us-status pl-err';
          });
      });

      dsRestart.addEventListener('click', () => {
        dsStatus.textContent = tLocale('正在重启服务…', 'Restarting server…');
        void tauriInvoke('desktop_shell_restart_server')
          .then(renderDesktopState)
          .catch((err: unknown) => {
            dsStatus.textContent = `${tLocale('重启失败', 'Restart failed')}: ${err instanceof Error ? err.message : String(err)}`;
            dsStatus.className = 'pl-us-status pl-err';
          });
      });

      dsOpenBrowser.addEventListener('click', () => {
        if (!currentLocalUrl) return;
        void tauriInvoke('desktop_shell_open_external', { url: currentLocalUrl }).catch(() => {});
      });

      dsExportCa.addEventListener('click', () => {
        void tauriInvoke('desktop_shell_get_ca_cert_pem')
          .then((pem: string) => {
            const blob = new Blob([pem], { type: 'application/x-x509-ca-cert' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'pureluker-ca.crt';
            a.click();
            URL.revokeObjectURL(url);
            dsCertHint.textContent = tLocale('已导出 pureluker-ca.crt（导入系统/手机信任后消除 HTTPS 红锁）', 'Exported pureluker-ca.crt (trust in OS/phone to clear HTTPS warning)');
          })
          .catch((err: unknown) => {
            dsCertHint.textContent = `${tLocale('导出 CA 失败', 'Export CA failed')}: ${err instanceof Error ? err.message : String(err)}`;
          });
      });

      const refreshLogs = () => {
        void tauriInvoke('desktop_shell_get_logs')
          .then((entries: any[]) => {
            if (!Array.isArray(entries) || entries.length === 0) {
              dsLogsPre.textContent = tLocale('暂无日志', 'No logs yet');
              return;
            }
            dsLogsPre.textContent = entries
              .map((e) => `[${new Date((e.ts_ms || 0)).toISOString()}] [${e.level || 'info'}] ${e.peer || ''} ${e.method || ''} ${e.path || ''} ${e.status || ''} ${e.message || ''}`.trim())
              .join('\n');
          })
          .catch(() => {
            dsLogsPre.textContent = tLocale('读取日志失败', 'Failed to read logs');
          });
      };

      dsLogsToggle.addEventListener('click', () => {
        const open = dsLogsDrawer.style.display !== 'none';
        dsLogsDrawer.style.display = open ? 'none' : 'flex';
        if (!open) refreshLogs();
      });
      dsLogsRefresh.addEventListener('click', refreshLogs);
      dsLogsClear.addEventListener('click', () => {
        void tauriInvoke('desktop_shell_clear_logs').then(refreshLogs).catch(() => {});
      });

      // Desktop reload shortcuts (F5 / Ctrl+R / Ctrl+Shift+R) matching Luker desktop shell
      if (!(globalThis as any).__PL_DESKTOP_SHORTCUTS_BOUND__) {
        (globalThis as any).__PL_DESKTOP_SHORTCUTS_BOUND__ = true;
        window.addEventListener('keydown', (ev: KeyboardEvent) => {
          if (ev.altKey || ev.metaKey) return;
          if (ev.key === 'F5' || (ev.ctrlKey && ev.key.toLowerCase() === 'r')) {
            ev.preventDefault();
            window.location.reload();
          }
        });
      }
    }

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
