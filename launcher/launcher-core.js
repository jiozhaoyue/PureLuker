/**
 * Isomorphic PureLuker in-page overlay launcher.
 * Compiled into BOTH:
 *   1. Tampermonkey userscript (PureLuker.user.js) -> loads Pages/Serverless/Docker URL
 *   2. MV3 Extension content script (content-launcher.js) -> loads local chrome-extension://.../web/index.html
 */
export function mountPureLukerOverlay({ getAppUrl, label = 'PureLuker' }) {
  if (document.getElementById('pureluker-toggle-btn')) return;

  let overlay = null;
  let visible = false;

  const ensureOverlay = () => {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'pureluker-overlay-root';
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483640',
      background: '#15171a',
      display: 'none',
    });

    const iframe = document.createElement('iframe');
    iframe.src = getAppUrl();
    iframe.allow = 'clipboard-read; clipboard-write';
    Object.assign(iframe.style, {
      width: '100%',
      height: '100%',
      border: '0',
      display: 'block',
    });
    overlay.appendChild(iframe);
    document.body.appendChild(overlay);
    return overlay;
  };

  const toggleBtn = document.createElement('button');
  toggleBtn.id = 'pureluker-toggle-btn';
  toggleBtn.type = 'button';
  toggleBtn.textContent = label;
  Object.assign(toggleBtn.style, {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483645',
    padding: '10px 14px',
    borderRadius: '999px',
    border: '1px solid rgba(255,255,255,0.22)',
    background: '#15171a',
    color: '#f3f4f6',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
  });

  toggleBtn.addEventListener('click', () => {
    const root = ensureOverlay();
    visible = !visible;
    root.style.display = visible ? 'block' : 'none';
    toggleBtn.textContent = visible ? '返回 AI Studio' : label;
  });

  document.body.appendChild(toggleBtn);
}
