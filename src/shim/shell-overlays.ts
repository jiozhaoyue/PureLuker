import { tLocale } from './i18n.js';

const OVERLAY_Z = '2147483640';

function createDarkBackdrop(id: string): HTMLDivElement {
  document.getElementById(id)?.remove();
  const backdrop = document.createElement('div');
  backdrop.id = id;
  backdrop.style.cssText = [
    'position:fixed',
    'inset:0',
    `z-index:${OVERLAY_Z}`,
    'background:rgba(10,12,16,0.86)',
    'backdrop-filter:blur(6px)',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:16px',
    'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
    'color:#e6edf3',
  ].join(';');
  return backdrop;
}

function createDarkCard(): HTMLDivElement {
  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%',
    'max-width:440px',
    'background:#161b22',
    'border:1px solid #30363d',
    'border-radius:12px',
    'padding:20px',
    'box-shadow:0 16px 48px rgba(0,0,0,0.55)',
    'display:flex',
    'flex-direction:column',
    'gap:12px',
  ].join(';');
  return card;
}

export function showVaultUnlockModal(
  onUnlock: (passphrase: string) => Promise<boolean>,
  onWipe?: () => Promise<void>,
): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Vault is locked and no DOM is available to prompt for passphrase'));
  }
  return new Promise<void>((resolve) => {
    const mount = () => {
      const backdrop = createDarkBackdrop('pl_vault_unlock_modal');
      const card = createDarkCard();
      card.innerHTML = `
        <div style="font-size:16px;font-weight:600;color:#f0f6fc;">
          ${tLocale('本地加密保险库已锁定', 'Local Encrypted Vault Locked')}
        </div>
        <div style="font-size:13px;color:#8b949e;line-height:1.5;">
          ${tLocale(
            '请输入口令解锁本地 IndexedDB 数据。解锁后仅驻留当前会话内存，刷新或关闭页面自动清零。',
            'Enter your passphrase to unlock local IndexedDB data. Keys stay in memory only for this session.',
          )}
        </div>
        <form id="pl_vault_unlock_form" style="display:flex;flex-direction:column;gap:10px;">
          <input id="pl_vault_unlock_input" type="password" autocomplete="current-password" autofocus
            placeholder="${tLocale('输入保险库口令', 'Enter vault passphrase')}"
            style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #30363d;background:#0d1117;color:#f0f6fc;font-size:14px;outline:none;" />
          <div id="pl_vault_unlock_err" style="font-size:12px;color:#f85149;min-height:16px;"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
            ${
              onWipe
                ? `<button id="pl_vault_wipe_btn" type="button" style="padding:8px 12px;border-radius:8px;border:1px solid #6e2b2b;background:#2a1215;color:#ff7b72;cursor:pointer;font-size:12px;">${tLocale('忘记口令（清空本地数据）', 'Forgot Passphrase (Wipe Data)')}</button>`
                : ''
            }
            <button id="pl_vault_unlock_submit" type="submit" style="padding:8px 16px;border-radius:8px;border:1px solid #238636;background:#238636;color:#ffffff;cursor:pointer;font-size:13px;font-weight:600;">
              ${tLocale('解锁进入', 'Unlock')}
            </button>
          </div>
        </form>
      `;
      backdrop.appendChild(card);
      (document.body || document.documentElement).appendChild(backdrop);

      const form = card.querySelector<HTMLFormElement>('#pl_vault_unlock_form')!;
      const input = card.querySelector<HTMLInputElement>('#pl_vault_unlock_input')!;
      const errEl = card.querySelector<HTMLElement>('#pl_vault_unlock_err')!;
      const submitBtn = card.querySelector<HTMLButtonElement>('#pl_vault_unlock_submit')!;
      const wipeBtn = card.querySelector<HTMLButtonElement>('#pl_vault_wipe_btn');
      setTimeout(() => input.focus(), 20);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const pass = input.value;
        if (!pass) {
          errEl.textContent = tLocale('请输入口令', 'Passphrase is required');
          return;
        }
        submitBtn.disabled = true;
        errEl.textContent = tLocale('正在派生密钥并验证…', 'Deriving key and verifying…');
        errEl.style.color = '#8b949e';
        try {
          const ok = await onUnlock(pass);
          if (ok) {
            backdrop.remove();
            resolve();
            return;
          }
          errEl.style.color = '#f85149';
          errEl.textContent = tLocale('口令错误，请重试', 'Incorrect passphrase, please try again');
          input.select();
        } catch (err) {
          errEl.style.color = '#f85149';
          errEl.textContent = err instanceof Error ? err.message : String(err);
        } finally {
          submitBtn.disabled = false;
        }
      });

      if (wipeBtn && onWipe) {
        let armed = false;
        wipeBtn.addEventListener('click', async () => {
          if (!armed) {
            armed = true;
            wipeBtn.textContent = tLocale('再次点击确认彻底清空', 'Click again to confirm wipe');
            return;
          }
          wipeBtn.disabled = true;
          try {
            await onWipe();
            backdrop.remove();
            resolve();
          } catch (err) {
            errEl.style.color = '#f85149';
            errEl.textContent = err instanceof Error ? err.message : String(err);
            wipeBtn.disabled = false;
          }
        });
      }
    };

    if (document.body) {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
  });
}

let activeEndpointPrompt: Promise<'once' | 'always' | 'deny'> | null = null;

export function showEndpointAuthModal(host: string, url: string): Promise<'once' | 'always' | 'deny'> {
  if (typeof document === 'undefined') return Promise.resolve('deny');
  if (activeEndpointPrompt) {
    return activeEndpointPrompt.then(() => showEndpointAuthModal(host, url));
  }
  const p = new Promise<'once' | 'always' | 'deny'>((resolve) => {
    const backdrop = createDarkBackdrop('pl_endpoint_auth_modal');
    const card = createDarkCard();
    const safeHost = host.replace(/[<>&"]/g, '');
    const safeUrl = url.slice(0, 180).replace(/[<>&"]/g, '');
    card.innerHTML = `
      <div style="font-size:15px;font-weight:600;color:#f0f6fc;">
        ${tLocale('出站端点授权确认', 'Outbound Endpoint Authorization')}
      </div>
      <div style="font-size:13px;color:#8b949e;line-height:1.5;">
        ${tLocale('当前已开启出站端点白名单守卫，检测到未授权外部主机请求：', 'Outbound endpoint guard is active. An unauthorized host was requested:')}
      </div>
      <div style="padding:8px 10px;border-radius:8px;background:#0d1117;border:1px solid #30363d;font-family:monospace;font-size:12px;word-break:break-all;">
        <div style="color:#58a6ff;font-weight:600;">${safeHost}</div>
        <div style="color:#8b949e;margin-top:4px;">${safeUrl}</div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:4px;">
        <button id="pl_ep_deny" type="button" style="padding:7px 12px;border-radius:8px;border:1px solid #6e2b2b;background:#2a1215;color:#ff7b72;cursor:pointer;font-size:12px;">${tLocale('拦截', 'Block')}</button>
        <button id="pl_ep_once" type="button" style="padding:7px 12px;border-radius:8px;border:1px solid #30363d;background:#21262d;color:#f0f6fc;cursor:pointer;font-size:12px;">${tLocale('本次放行', 'Allow Once')}</button>
        <button id="pl_ep_always" type="button" style="padding:7px 14px;border-radius:8px;border:1px solid #238636;background:#238636;color:#ffffff;cursor:pointer;font-size:12px;font-weight:600;">${tLocale('永久加入白名单', 'Always Allow')}</button>
      </div>
    `;
    backdrop.appendChild(card);
    (document.body || document.documentElement).appendChild(backdrop);

    const finish = (choice: 'once' | 'always' | 'deny') => {
      backdrop.remove();
      resolve(choice);
    };
    card.querySelector('#pl_ep_deny')?.addEventListener('click', () => finish('deny'));
    card.querySelector('#pl_ep_once')?.addEventListener('click', () => finish('once'));
    card.querySelector('#pl_ep_always')?.addEventListener('click', () => finish('always'));
  }).finally(() => {
    activeEndpointPrompt = null;
  });
  activeEndpointPrompt = p;
  return p;
}

export function showBootErrorFallback(err: unknown): void {
  if (typeof document === 'undefined') return;
  const msg = err instanceof Error ? err.stack || err.message : String(err);
  const mount = () => {
    const backdrop = createDarkBackdrop('pl_boot_error_modal');
    const card = createDarkCard();
    card.style.maxWidth = '540px';
    card.innerHTML = `
      <div style="font-size:16px;font-weight:600;color:#ff7b72;">
        ${tLocale('PureLuker 运行时启动失败', 'PureLuker Runtime Boot Failed')}
      </div>
      <div style="font-size:13px;color:#8b949e;">
        ${tLocale('可尝试刷新重试，或以安全模式重启（自动停用第三方扩展与自定义 CSS，不删除任何角色/聊天数据）。', 'Retry reloading or restart in Safe Mode (disables 3rd-party extensions & custom CSS without touching data).')}
      </div>
      <pre style="margin:0;padding:10px;border-radius:8px;background:#0d1117;border:1px solid #30363d;color:#f85149;font-size:11px;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-word;"></pre>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button id="pl_boot_safe" type="button" style="padding:8px 12px;border-radius:8px;border:1px solid #9e6a03;background:#2d2006;color:#f2cc60;cursor:pointer;font-size:12px;">${tLocale('安全模式重启', 'Restart in Safe Mode')}</button>
        <button id="pl_boot_reload" type="button" style="padding:8px 14px;border-radius:8px;border:1px solid #238636;background:#238636;color:#ffffff;cursor:pointer;font-size:12px;font-weight:600;">${tLocale('重新加载', 'Reload')}</button>
      </div>
    `;
    card.querySelector('pre')!.textContent = msg;
    backdrop.appendChild(card);
    (document.body || document.documentElement).appendChild(backdrop);
    card.querySelector('#pl_boot_reload')?.addEventListener('click', () => location.reload());
    card.querySelector('#pl_boot_safe')?.addEventListener('click', () => {
      const u = new URL(location.href);
      u.searchParams.set('safe_mode', '1');
      location.href = u.href;
    });
  };
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

export function getIdleAutoLockMinutes(): number {
  try {
    const raw = Number(localStorage.getItem('pureluker_vault_idle_mins') || '0');
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function setIdleAutoLockMinutes(mins: number): void {
  try {
    const v = Math.max(0, Math.floor(mins));
    if (v > 0) localStorage.setItem('pureluker_vault_idle_mins', String(v));
    else localStorage.removeItem('pureluker_vault_idle_mins');
  } catch {}
}

export function installIdleAutoLock(onLock: () => Promise<void>): void {
  if (typeof window === 'undefined') return;
  if ((globalThis as any).__PL_IDLE_LOCK_INSTALLED__) return;
  (globalThis as any).__PL_IDLE_LOCK_INSTALLED__ = true;
  let lastActivity = Date.now();
  const bump = () => {
    lastActivity = Date.now();
  };
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) {
    window.addEventListener(ev, bump, { passive: true });
  }
  setInterval(() => {
    const mins = getIdleAutoLockMinutes();
    if (mins <= 0) return;
    if (Date.now() - lastActivity >= mins * 60_000) {
      lastActivity = Date.now();
      void onLock();
    }
  }, 15_000);
}

export function applyShellRuntimePreferences(
  snap: any,
  tauriInvoke: ((cmd: string, args?: Record<string, unknown>) => Promise<any>) | null,
  webPlatform?: { acquireWakeLock: () => Promise<unknown>; releaseWakeLock: () => Promise<unknown> },
): void {
  const cfg = snap?.config || {};
  // 1. Mobile CSS zoom fallback (desktop uses native WebviewWindow.set_zoom)
  if (!snap?.desktop && typeof document !== 'undefined') {
    const zoom = Number(cfg.webview_zoom) || 1.0;
    const clamped = Math.max(0.5, Math.min(2.0, zoom));
    (document.documentElement.style as any).zoom = clamped === 1.0 ? '' : String(clamped);
  }
  // 2. WakeLock (Web Screen WakeLock + Android Native Foreground Service Keep-Alive)
  const wakeOn = Boolean(cfg.wake_lock_enabled);
  try {
    const androidBridge = (globalThis as any).PureLukerAndroid;
    if (androidBridge && typeof androidBridge.setKeepAlive === 'function') {
      androidBridge.setKeepAlive(wakeOn);
    }
  } catch {}
  if (webPlatform) {
    if (wakeOn) void webPlatform.acquireWakeLock();
    else void webPlatform.releaseWakeLock();
  }
  // 3. External links open in system browser (desktop)
  if (typeof document !== 'undefined' && tauriInvoke && !(globalThis as any).__PL_EXT_LINK_HOOKED__) {
    (globalThis as any).__PL_EXT_LINK_HOOKED__ = true;
    (globalThis as any).__PL_OPEN_EXT_IN_BROWSER__ = Boolean(cfg.open_external_links_in_browser ?? true);
    document.addEventListener('click', (ev) => {
      if (!(globalThis as any).__PL_OPEN_EXT_IN_BROWSER__) return;
      const target = (ev.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!target) return;
      const href = target.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) return;
      try {
        const parsed = new URL(href);
        if (parsed.origin !== location.origin) {
          ev.preventDefault();
          void tauriInvoke('desktop_shell_open_external', { url: parsed.href }).catch(() => {});
        }
      } catch {}
    });
  } else if (typeof document !== 'undefined') {
    (globalThis as any).__PL_OPEN_EXT_IN_BROWSER__ = Boolean(cfg.open_external_links_in_browser ?? true);
  }

  // 4. Lightweight desktop dark context menu
  if (snap?.desktop && typeof document !== 'undefined' && tauriInvoke && !(globalThis as any).__PL_CTX_MENU_HOOKED__) {
    (globalThis as any).__PL_CTX_MENU_HOOKED__ = true;
    let menuEl: HTMLDivElement | null = null;
    const closeMenu = () => {
      menuEl?.remove();
      menuEl = null;
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('blur', closeMenu);
    window.addEventListener('contextmenu', (ev: MouseEvent) => {
      if (ev.shiftKey) return; // Shift+RightClick preserves browser default
      const sel = window.getSelection()?.toString() || '';
      const activeEl = ev.target as HTMLElement | null;
      const isEditable =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        Boolean(activeEl?.isContentEditable);
      ev.preventDefault();
      closeMenu();
      const menu = document.createElement('div');
      menu.style.cssText = [
        'position:fixed',
        `left:${Math.min(ev.clientX, window.innerWidth - 180)}px`,
        `top:${Math.min(ev.clientY, window.innerHeight - 190)}px`,
        `z-index:${OVERLAY_Z}`,
        'min-width:160px',
        'background:#161b22',
        'border:1px solid #30363d',
        'border-radius:8px',
        'padding:4px',
        'box-shadow:0 8px 24px rgba(0,0,0,0.55)',
        'color:#e6edf3',
        'font-size:12px',
        'font-family:system-ui,-apple-system,sans-serif',
      ].join(';');
      const addItem = (label: string, fn: () => void, disabled = false) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.disabled = disabled;
        btn.style.cssText = [
          'display:block',
          'width:100%',
          'text-align:left',
          'padding:6px 10px',
          'border:none',
          'border-radius:6px',
          'background:transparent',
          `color:${disabled ? '#6e7681' : '#e6edf3'}`,
          `cursor:${disabled ? 'default' : 'pointer'}`,
        ].join(';');
        if (!disabled) {
          btn.addEventListener('mouseenter', () => { btn.style.background = '#21262d'; });
          btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
          btn.addEventListener('click', () => {
            closeMenu();
            fn();
          });
        }
        menu.appendChild(btn);
      };
      addItem(tLocale('复制', 'Copy'), () => { void navigator.clipboard?.writeText(sel); }, !sel);
      addItem(tLocale('粘贴', 'Paste'), () => {
        void navigator.clipboard?.readText().then((txt) => {
          if (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) {
            const start = activeEl.selectionStart ?? activeEl.value.length;
            const end = activeEl.selectionEnd ?? activeEl.value.length;
            activeEl.setRangeText(txt, start, end, 'end');
            activeEl.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }).catch(() => {});
      }, !isEditable);
      addItem(tLocale('重新加载', 'Reload'), () => location.reload());
      addItem(tLocale('重置缩放 (100%)', 'Reset Zoom (100%)'), () => {
        void tauriInvoke('desktop_shell_set_zoom', { zoom: 1.0 }).catch(() => {});
      });
      document.body.appendChild(menu);
      menuEl = menu;
    });
  }
}
