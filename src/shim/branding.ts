const BRAND_TITLE = 'PureLuker';

export function installDynamicBranding(): void {
  if (typeof document === 'undefined') return;

  const ensureTitle = () => {
    if (document.title && /\bLuker\b/.test(document.title) && !document.title.includes(BRAND_TITLE)) {
      document.title = document.title.replace(/\bLuker\b/g, BRAND_TITLE);
    } else if (!document.title) {
      document.title = BRAND_TITLE;
    }
  };

  ensureTitle();

  const titleEl = document.querySelector('title');
  if (titleEl && typeof MutationObserver !== 'undefined') {
    const obs = new MutationObserver(ensureTitle);
    obs.observe(titleEl, { childList: true, characterData: true, subtree: true });
  }
}
