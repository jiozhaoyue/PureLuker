const APP_URL = chrome.runtime.getURL('web/index.html');

chrome.action.onClicked.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: `${APP_URL}*` });
  if (tabs.length > 0 && tabs[0].id !== undefined) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    if (tabs[0].windowId !== undefined) {
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: APP_URL });
});
