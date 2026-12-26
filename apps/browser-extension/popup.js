/* PureLuker MV3 Extension Popup — License: AGPL-3.0-only */
(function () {
  const DEFAULT_URL = 'https://jiozhaoyue.github.io/PureLuker/';
  const ST_SUBPATH = 'st/';
  const STORAGE_KEY = 'pureluker_instance_url';
  const extApi = typeof browser !== 'undefined' && browser?.runtime ? browser : (typeof chrome !== 'undefined' ? chrome : null);

  const urlInput = document.getElementById('pl-url');
  const verEl = document.getElementById('pl-ver');
  const statusEl = document.getElementById('pl-status');

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  function normalizeHttpUrl(raw) {
    const trimmed = String(raw || '').trim() || DEFAULT_URL;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.pathname.endsWith('/')) parsed.pathname += '/';
    return parsed.toString();
  }

  function readSavedUrl() {
    return new Promise((resolve) => {
      if (!extApi?.storage?.local?.get) {
        resolve(DEFAULT_URL);
        return;
      }
      try {
        const res = extApi.storage.local.get(STORAGE_KEY, (data) => {
          resolve(data && data[STORAGE_KEY] ? String(data[STORAGE_KEY]) : DEFAULT_URL);
        });
        if (res && typeof res.then === 'function') {
          res.then((data) => resolve(data && data[STORAGE_KEY] ? String(data[STORAGE_KEY]) : DEFAULT_URL)).catch(() => resolve(DEFAULT_URL));
        }
      } catch {
        resolve(DEFAULT_URL);
      }
    });
  }

  function writeSavedUrl(val) {
    return new Promise((resolve) => {
      if (!extApi?.storage?.local?.set) {
        resolve();
        return;
      }
      const payload = {};
      payload[STORAGE_KEY] = val;
      try {
        const res = extApi.storage.local.set(payload, () => resolve());
        if (res && typeof res.then === 'function') res.then(() => resolve()).catch(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  function openUrl(targetUrl) {
    if (extApi?.tabs?.create) {
      extApi.tabs.create({ url: targetUrl });
    } else {
      window.open(targetUrl, '_blank', 'noopener');
    }
  }

  function switchActiveTabMode(mode) {
    if (!extApi?.tabs?.query || !extApi?.tabs?.update) {
      setStatus('当前环境不支持标签页切换 API');
      return;
    }
    extApi.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = Array.isArray(tabs) ? tabs[0] : null;
      if (!tab || !tab.id || !tab.url) {
        setStatus('无法读取当前标签页地址');
        return;
      }
      try {
        const u = new URL(tab.url);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') {
          setStatus('仅支持 http/https 页面');
          return;
        }
        u.searchParams.set('pureluker', mode);
        extApi.tabs.update(tab.id, { url: u.toString() });
        setStatus('已请求切换为 ' + mode);
      } catch {
        setStatus('当前页面地址无效');
      }
    });
  }

  try {
    const mf = extApi?.runtime?.getManifest?.();
    if (mf && verEl) {
      verEl.textContent = 'v' + (mf.version_name || mf.version) + ' · AGPL-3.0-only';
    }
  } catch {}

  readSavedUrl().then((saved) => {
    if (urlInput) urlInput.value = saved;
  });

  document.getElementById('pl-save')?.addEventListener('click', async () => {
    const normalized = normalizeHttpUrl(urlInput?.value);
    if (!normalized) {
      setStatus('请输入有效的 http:// 或 https:// 地址');
      return;
    }
    if (urlInput) urlInput.value = normalized;
    await writeSavedUrl(normalized);
    setStatus('已保存实例地址');
  });

  document.getElementById('pl-open')?.addEventListener('click', () => {
    const normalized = normalizeHttpUrl(urlInput?.value) || DEFAULT_URL;
    openUrl(normalized);
  });

  document.getElementById('pl-open-st')?.addEventListener('click', () => {
    const normalized = normalizeHttpUrl(urlInput?.value) || DEFAULT_URL;
    openUrl(new URL(ST_SUBPATH, normalized).toString());
  });

  document.getElementById('pl-mode-pure')?.addEventListener('click', () => switchActiveTabMode('pure'));
  document.getElementById('pl-mode-host')?.addEventListener('click', () => switchActiveTabMode('host'));
})();
