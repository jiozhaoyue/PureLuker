import { mountPureLukerOverlay } from './overlay.js';

mountPureLukerOverlay({
  getAppUrl: () => chrome.runtime.getURL('web/index.html'),
  label: 'PureLuker',
});
