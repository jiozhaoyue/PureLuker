import {
  DEFAULT_HOST_SETTINGS,
  HOST_SETTINGS_STORAGE_KEY,
  coerceHostSettings,
  decodeSettingsHash,
  encodeSettingsHash,
  parseAllowedOriginsText,
  readHostSettings,
  writeHostSettings,
  type HostSettings,
} from '../shim/host-settings.js';
import { isZhLocale, tLocale } from '../shim/i18n.js';
import { HOST_UI_I18N } from './host-settings-i18n.js';

declare const __PURELUKER_VERSION__: string | undefined;
declare const __PURELUKER_BRAND__: string | undefined;

interface ExtStorageApi {
  local?: {
    get?: (key: string, cb?: (data: Record<string, unknown>) => void) => Promise<Record<string, unknown>> | void;
    set?: (data: Record<string, unknown>, cb?: () => void) => Promise<void> | void;
  };
}

interface ExtApiLike {
  storage?: ExtStorageApi;
  tabs?: {
    create?: (opts: { url: string }) => void;
    query?: (opts: { active: boolean; currentWindow: boolean }, cb: (tabs: Array<{ id?: number; url?: string }>) => void) => void;
    update?: (id: number, opts: { url: string }) => void;
  };
  runtime?: {
    getManifest?: () => { version?: string; version_name?: string };
  };
}

const g = globalThis as unknown as Record<string, any>;
const extApi: ExtApiLike | null =
  typeof g.browser !== 'undefined' && g.browser?.runtime
    ? (g.browser as ExtApiLike)
    : typeof g.chrome !== 'undefined' && g.chrome?.runtime
      ? (g.chrome as ExtApiLike)
      : null;

const isExtensionPopup = Boolean(extApi?.runtime?.getManifest && (location.protocol === 'chrome-extension:' || location.protocol === 'moz-extension:'));
if (isExtensionPopup) {
  document.documentElement.classList.add('pl-ext-mode');
}

const brandName = typeof __PURELUKER_BRAND__ !== 'undefined' && __PURELUKER_BRAND__ ? __PURELUKER_BRAND__ : 'PureLuker';
const versionLabel = (() => {
  try {
    const mf = extApi?.runtime?.getManifest?.();
    if (mf) return `v${mf.version_name || mf.version}`;
  } catch {}
  return typeof __PURELUKER_VERSION__ !== 'undefined' && __PURELUKER_VERSION__ ? `v${__PURELUKER_VERSION__}` : 'v0.1.0';
})();

const verEl = document.getElementById('pl-ver');
const headingEl = document.getElementById('pl-heading');
const instanceInput = document.getElementById('pl-instance-url') as HTMLInputElement | null;
const modeSelect = document.getElementById('pl-host-mode') as HTMLSelectElement | null;
const originsArea = document.getElementById('pl-allowed-origins') as HTMLTextAreaElement | null;
const proxyUrlInput = document.getElementById('pl-proxy-url') as HTMLInputElement | null;
const proxyKeyInput = document.getElementById('pl-proxy-key') as HTMLInputElement | null;
const statusEl = document.getElementById('pl-status');
const syncBadge = document.getElementById('pl-sync-badge');

if (verEl) verEl.textContent = `${versionLabel} · AGPL-3.0-only`;

function tr(key: keyof typeof HOST_UI_I18N): string {
  const entry = HOST_UI_I18N[key];
  return tLocale(entry.zh, entry.en);
}

let userscriptActive = Boolean(g.__PURELUKER_USERSCRIPT_ACTIVE__);

function updateUserscriptBadge(): void {
  if (!syncBadge) return;
  if (isExtensionPopup) syncBadge.textContent = tr('badgeExt');
  else if (userscriptActive) syncBadge.textContent = tr('badgeUserscript');
  else syncBadge.textContent = tr('badgeWeb');
}

function applyLocaleToDom(): void {
  const zh = isZhLocale();
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  document.title = `${brandName} · ${tr('titleSuffix')}`;
  if (headingEl) headingEl.textContent = `${brandName} ${tr('headingSuffix')}`;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as keyof typeof HOST_UI_I18N | undefined;
    if (key && HOST_UI_I18N[key]) el.textContent = tr(key);
  });
  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder as keyof typeof HOST_UI_I18N | undefined;
    if (key && HOST_UI_I18N[key]) el.placeholder = tr(key);
  });
  updateUserscriptBadge();
}

function setStatus(msg: string, isError = false): void {
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.classList.toggle('is-error', isError);
}

function readFromExtensionStorage(): Promise<HostSettings | null> {
  return new Promise((resolve) => {
    const getter = extApi?.storage?.local?.get;
    if (!getter) {
      resolve(null);
      return;
    }
    try {
      const maybe = getter(HOST_SETTINGS_STORAGE_KEY, (data) => {
        const hit = data?.[HOST_SETTINGS_STORAGE_KEY];
        resolve(hit && typeof hit === 'object' ? coerceHostSettings(hit as Partial<HostSettings>) : null);
      });
      if (maybe && typeof (maybe as Promise<Record<string, unknown>>).then === 'function') {
        (maybe as Promise<Record<string, unknown>>)
          .then((data) => {
            const hit = data?.[HOST_SETTINGS_STORAGE_KEY];
            resolve(hit && typeof hit === 'object' ? coerceHostSettings(hit as Partial<HostSettings>) : null);
          })
          .catch(() => resolve(null));
      }
    } catch {
      resolve(null);
    }
  });
}

function writeToExtensionStorage(settings: HostSettings): Promise<void> {
  return new Promise((resolve) => {
    const setter = extApi?.storage?.local?.set;
    if (!setter) {
      resolve();
      return;
    }
    const payload: Record<string, unknown> = { [HOST_SETTINGS_STORAGE_KEY]: settings };
    try {
      const maybe = setter(payload, () => resolve());
      if (maybe && typeof (maybe as Promise<void>).then === 'function') {
        (maybe as Promise<void>).then(() => resolve()).catch(() => resolve());
      }
    } catch {
      resolve();
    }
  });
}

function renderForm(s: HostSettings): void {
  if (instanceInput) instanceInput.value = s.instanceUrl;
  if (modeSelect) modeSelect.value = s.hostMode;
  if (originsArea) originsArea.value = s.allowedOrigins.join('\n');
  if (proxyUrlInput) proxyUrlInput.value = s.proxyUrl;
  if (proxyKeyInput) proxyKeyInput.value = s.proxyKey;
}

function readForm(): HostSettings {
  return coerceHostSettings({
    instanceUrl: instanceInput?.value || DEFAULT_HOST_SETTINGS.instanceUrl,
    hostMode: (modeSelect?.value === 'host' ? 'host' : 'pure'),
    allowedOrigins: parseAllowedOriginsText(originsArea?.value || ''),
    proxyUrl: proxyUrlInput?.value || '',
    proxyKey: proxyKeyInput?.value || '',
  });
}

async function saveUnified(next: HostSettings): Promise<HostSettings> {
  const clean = writeHostSettings(next, typeof localStorage !== 'undefined' ? localStorage : null);
  if (isExtensionPopup) {
    await writeToExtensionStorage(clean);
  }
  window.dispatchEvent(new CustomEvent('pureluker:settings-save', { detail: clean }));
  renderForm(clean);
  return clean;
}

function openUrl(targetUrl: string): void {
  if (extApi?.tabs?.create) extApi.tabs.create({ url: targetUrl });
  else window.open(targetUrl, '_blank', 'noopener');
}

function switchTabMode(mode: 'pure' | 'host'): void {
  if (extApi?.tabs?.query && extApi?.tabs?.update) {
    extApi.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = Array.isArray(tabs) ? tabs[0] : null;
      if (!tab?.id || !tab.url) {
        setStatus(tr('errNoTabUrl'), true);
        return;
      }
      try {
        const u = new URL(tab.url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          setStatus(tr('errHttpOnly'), true);
          return;
        }
        u.searchParams.set('pureluker', mode);
        extApi?.tabs?.update?.(tab.id, { url: u.toString() });
        setStatus(mode === 'pure' ? tr('statusSwitchedPure') : tr('statusSwitchedHost'));
      } catch {
        setStatus(tr('errInvalidUrl'), true);
      }
    });
    return;
  }
  try {
    localStorage.setItem('pureluker.host_mode', mode);
  } catch {}
  const target = new URL('./', readForm().instanceUrl);
  target.searchParams.set('pureluker', mode);
  window.location.href = target.toString();
}

window.addEventListener('pureluker:userscript-ready', () => {
  userscriptActive = true;
  updateUserscriptBadge();
});
window.addEventListener('pureluker:settings-saved', () => setStatus(tr('statusSavedGm')));

document.getElementById('pl-lang-toggle')?.addEventListener('click', () => {
  const next = isZhLocale() ? 'en' : 'zh-CN';
  try {
    localStorage.setItem('language', next);
    localStorage.setItem('pureluker-docs-lang', next === 'zh-CN' ? 'zh' : 'en');
  } catch {}
  applyLocaleToDom();
});

async function boot(): Promise<void> {
  applyLocaleToDom();
  const fromHash = decodeSettingsHash(location.hash);
  const fromLocal = readHostSettings(typeof localStorage !== 'undefined' ? localStorage : null);
  const fromExt = isExtensionPopup ? await readFromExtensionStorage() : null;
  const initial = fromHash || fromExt || fromLocal;
  renderForm(initial);
  if (fromHash) {
    await saveUnified(fromHash);
    setStatus(tr('statusImportedHash'));
  }
  updateUserscriptBadge();
  window.dispatchEvent(new Event('pureluker:settings-ping'));
}

document.getElementById('pl-save')?.addEventListener('click', async () => {
  await saveUnified(readForm());
  setStatus(isExtensionPopup ? tr('statusSavedExt') : tr('statusSavedShared'));
});

document.getElementById('pl-reset-origins')?.addEventListener('click', () => {
  if (originsArea) originsArea.value = DEFAULT_HOST_SETTINGS.allowedOrigins.join('\n');
  setStatus(tr('statusResetOrigins'));
});

document.getElementById('pl-open')?.addEventListener('click', () => {
  openUrl(readForm().instanceUrl);
});

document.getElementById('pl-open-st')?.addEventListener('click', () => {
  openUrl(new URL('st/', readForm().instanceUrl).toString());
});

document.getElementById('pl-mode-pure')?.addEventListener('click', () => switchTabMode('pure'));
document.getElementById('pl-mode-host')?.addEventListener('click', () => switchTabMode('host'));

document.getElementById('pl-export')?.addEventListener('click', async () => {
  const json = JSON.stringify(readForm(), null, 2);
  try {
    await navigator.clipboard.writeText(json);
    setStatus(tr('statusCopiedJson'));
  } catch {
    const area = document.getElementById('pl-json-box') as HTMLTextAreaElement | null;
    if (area) {
      area.value = json;
      area.select();
    }
    setStatus(tr('statusGeneratedJson'));
  }
});

document.getElementById('pl-copy-sync-link')?.addEventListener('click', async () => {
  const s = await saveUnified(readForm());
  const url = `${new URL('pureluker-settings.html', s.instanceUrl).toString()}${encodeSettingsHash(s)}`;
  try {
    await navigator.clipboard.writeText(url);
    setStatus(tr('statusCopiedSyncLink'));
  } catch {
    setStatus(url);
  }
});

document.getElementById('pl-import')?.addEventListener('click', async () => {
  const area = document.getElementById('pl-json-box') as HTMLTextAreaElement | null;
  const raw = area?.value.trim() || '';
  if (!raw) {
    setStatus(tr('errPasteJson'), true);
    return;
  }
  try {
    const parsed = coerceHostSettings(JSON.parse(raw) as Partial<HostSettings>);
    await saveUnified(parsed);
    setStatus(tr('statusImportedJson'));
  } catch {
    setStatus(tr('errInvalidJson'), true);
  }
});

void boot();
