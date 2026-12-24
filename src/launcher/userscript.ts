import { mountPureLukerOverlay } from './overlay.js';

declare const __PURELUKER_DEFAULT_URL__: string;
declare function GM_getValue<T>(key: string, defaultValue: T): T;
declare function GM_setValue<T>(key: string, value: T): void;
declare function GM_registerMenuCommand(name: string, fn: () => void): void;

const STORAGE_KEY = 'pureluker_app_url';

const getAppUrl = (): string => {
  try {
    return typeof GM_getValue === 'function'
      ? GM_getValue(STORAGE_KEY, __PURELUKER_DEFAULT_URL__) || __PURELUKER_DEFAULT_URL__
      : __PURELUKER_DEFAULT_URL__;
  } catch {
    return __PURELUKER_DEFAULT_URL__;
  }
};

if (typeof GM_registerMenuCommand === 'function') {
  GM_registerMenuCommand('设置 PureLuker 部署地址（Pages / Serverless / Docker）', () => {
    const next = prompt('请输入 PureLuker 静态站点 URL：', getAppUrl());
    if (next && /^https?:\/\//.test(next.trim())) {
      GM_setValue(STORAGE_KEY, next.trim());
      location.reload();
    }
  });
  GM_registerMenuCommand('恢复默认 GitHub Pages 地址', () => {
    GM_setValue(STORAGE_KEY, __PURELUKER_DEFAULT_URL__);
    location.reload();
  });
}

mountPureLukerOverlay({ getAppUrl, label: 'PureLuker' });
