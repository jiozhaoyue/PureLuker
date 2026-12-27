import { tLocale } from './i18n.js';

export const PURELUKER_HOST_RINGS = [
  {
    value: 'pages-auto',
    get label() { return tLocale('Pages 自动更新 (SW + Releases)', 'Pages Auto-Update (SW + Releases)'); },
    get description() {
      return tLocale(
        '适用于 GitHub Pages / Web 托管：自动检查 Service Worker 与 PureLuker 版本，离线或限流时自动降级，不中断使用。',
        'For GitHub Pages / Web hosting: auto-checks Service Worker & PureLuker releases with offline graceful fallback.',
      );
    },
    recommended: true,
  },
  {
    value: 'local-fs',
    get label() { return tLocale('本地 FS / 离线锁定', 'Local FS / Offline Locked'); },
    get description() {
      return tLocale(
        '适用于本地文件 / 单文件 HTML / 离线模式：仅使用本地持久化存储，完全不请求 GitHub API。',
        'For local filesystem / single-file HTML / offline: locks to local storage without querying GitHub.',
      );
    },
    recommended: false,
  },
] as const;

export function getSuggestedDefaultRing(): string {
  const g = globalThis as Record<string, any>;
  if (g.__PL_SINGLEFILE_VFS__ || g.location?.protocol === 'file:') {
    return 'local-fs';
  }
  return 'pages-auto';
}

function appendHostRingOptionsToSelect(select: HTMLSelectElement, persistedRing?: string | null): void {
  if (select.dataset.plRingAugmented === '1') {
    if (persistedRing && select.value !== persistedRing && select.querySelector(`option[value="${persistedRing}"]`)) {
      select.value = persistedRing;
    }
    return;
  }
  select.dataset.plRingAugmented = '1';

  const anchor = select.querySelector('option[value="release"]');
  for (const ring of PURELUKER_HOST_RINGS) {
    if (select.querySelector(`option[value="${ring.value}"]`)) continue;
    const opt = document.createElement('option');
    opt.value = ring.value;
    opt.textContent = ring.label;
    if (anchor) select.insertBefore(opt, anchor);
    else select.appendChild(opt);
  }

  if (persistedRing && select.querySelector(`option[value="${persistedRing}"]`)) {
    select.value = persistedRing;
  }
}

async function persistHostRing(ring: string): Promise<boolean> {
  try {
    const res = await fetch('./api/users/update/ring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ring }),
    });
    if (res.ok && typeof navigator !== 'undefined' && ring === 'pages-auto') {
      void navigator.serviceWorker?.getRegistration?.('./').then((reg) => reg?.update()).catch(() => {});
    }
    return res.ok;
  } catch {
    return false;
  }
}

function enhanceOnboardingRadioModal(dialog: HTMLElement): void {
  const radioGroup = dialog.querySelector<HTMLElement>('.lw-onb-radio-group');
  if (!radioGroup || radioGroup.dataset.plRingCardsAugmented === '1') return;
  const firstCard = radioGroup.querySelector<HTMLButtonElement>('.lw-onb-card[data-ring]');
  if (!firstCard) return;

  radioGroup.dataset.plRingCardsAugmented = '1';

  const makeCard = (ring: (typeof PURELUKER_HOST_RINGS)[number]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lw-onb-card';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.tabIndex = -1;
    btn.dataset.ring = ring.value;
    btn.dataset.plCustomRing = ring.value;

    const head = document.createElement('div');
    head.className = 'lw-onb-card-head';
    const dot = document.createElement('span');
    dot.className = 'lw-onb-card-dot';
    dot.setAttribute('aria-hidden', 'true');
    const title = document.createElement('span');
    title.className = 'lw-onb-card-title';
    title.textContent = ring.label;
    head.appendChild(dot);
    head.appendChild(title);
    if (ring.recommended) {
      const pill = document.createElement('span');
      pill.className = 'popup-pill is-ok';
      pill.textContent = tLocale('推荐', 'Recommended');
      head.appendChild(pill);
    }
    const desc = document.createElement('p');
    desc.className = 'lw-onb-card-desc';
    desc.textContent = ring.description;
    btn.appendChild(head);
    btn.appendChild(desc);
    return btn;
  };

  let customSelected: string | null = null;
  const clearCustomSelection = () => {
    customSelected = null;
    for (const c of radioGroup.querySelectorAll<HTMLButtonElement>('.lw-onb-card[data-pl-custom-ring]')) {
      c.setAttribute('aria-checked', 'false');
      c.tabIndex = -1;
    }
  };

  for (const orig of radioGroup.querySelectorAll<HTMLButtonElement>('.lw-onb-card[data-ring]:not([data-pl-custom-ring])')) {
    orig.addEventListener('click', clearCustomSelection);
  }

  const defaultSuggested = getSuggestedDefaultRing();
  const inserted: HTMLButtonElement[] = [];
  for (const ring of PURELUKER_HOST_RINGS) {
    if (radioGroup.querySelector(`.lw-onb-card[data-ring="${ring.value}"]`)) continue;
    const card = makeCard(ring);
    card.addEventListener('click', () => {
      for (const all of radioGroup.querySelectorAll<HTMLButtonElement>('.lw-onb-card[data-ring]')) {
        const active = all === card;
        all.setAttribute('aria-checked', String(active));
        all.tabIndex = active ? 0 : -1;
      }
      customSelected = ring.value;
    });
    radioGroup.insertBefore(card, radioGroup.firstChild);
    inserted.push(card);
  }

  const suggestedCard = inserted.find((c) => c.dataset.ring === defaultSuggested);
  if (suggestedCard) {
    suggestedCard.click();
  }

  const confirmBtn = dialog.querySelector<HTMLButtonElement>('.lw-onb-foot-actions button.menu_button:last-child, .lw-onb-foot-actions button:last-child');
  if (confirmBtn && confirmBtn.dataset.plHooked !== '1') {
    confirmBtn.dataset.plHooked = '1';
    confirmBtn.addEventListener(
      'click',
      (ev) => {
        if (!customSelected) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const chosen = customSelected;
        confirmBtn.disabled = true;
        void persistHostRing(chosen).then((ok) => {
          const settingsSelect = document.getElementById('luker_update_ring') as HTMLSelectElement | null;
          if (settingsSelect) {
            appendHostRingOptionsToSelect(settingsSelect, chosen);
            settingsSelect.value = chosen;
            settingsSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }
          if (ok) {
            const closeBtn = dialog.querySelector<HTMLButtonElement>('.popup-head button');
            if (closeBtn) closeBtn.click();
            else (dialog as unknown as HTMLDialogElement)?.close?.();
            (globalThis as any).toastr?.success?.(
              tLocale(`已切换至 ${chosen} 更新通道。`, `Switched update channel to ${chosen}.`),
              'PureLuker',
            );
          } else {
            confirmBtn.disabled = false;
          }
        });
      },
      true,
    );
  }
}

function enhanceUpdateCenterSelect(select: HTMLSelectElement, lastPersisted: { value: string | null }): void {
  appendHostRingOptionsToSelect(select, lastPersisted.value);
  if (select.dataset.plChangeHooked === '1') return;
  select.dataset.plChangeHooked = '1';

  select.addEventListener(
    'change',
    (ev) => {
      const next = select.value;
      if (next !== 'pages-auto' && next !== 'local-fs') {
        lastPersisted.value = next;
        return;
      }
      // Keep upstream modal state consistent while persisting host ring cleanly
      lastPersisted.value = next;
      ev.stopImmediatePropagation();
      void persistHostRing(next).then((ok) => {
        if (ok) {
          (globalThis as any).toastr?.success?.(
            tLocale(`已切换并保存为 ${next} 通道。`, `Update channel saved as ${next}.`),
            'PureLuker',
          );
          const settingsSelect = document.getElementById('luker_update_ring') as HTMLSelectElement | null;
          if (settingsSelect && settingsSelect !== select) {
            appendHostRingOptionsToSelect(settingsSelect, next);
            settingsSelect.value = next;
          }
        }
      });
    },
    true,
  );
}

export function installUpdateCenterAdapter(): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  const lastPersisted: { value: string | null } = { value: null };

  const syncCurrentRingFromVersion = () => {
    void fetch('./version')
      .then((r) => (r.ok ? r.json() : null))
      .then((v: any) => {
        if (v && typeof v.updateRing === 'string') {
          lastPersisted.value = v.updateRing;
          const settingsSelect = document.getElementById('luker_update_ring') as HTMLSelectElement | null;
          if (settingsSelect) appendHostRingOptionsToSelect(settingsSelect, v.updateRing);
        }
      })
      .catch(() => {});
  };

  const scan = () => {
    const settingsSelect = document.getElementById('luker_update_ring') as HTMLSelectElement | null;
    if (settingsSelect) {
      appendHostRingOptionsToSelect(settingsSelect, lastPersisted.value);
      if (settingsSelect.dataset.plSettingsHooked !== '1') {
        settingsSelect.dataset.plSettingsHooked = '1';
        settingsSelect.addEventListener(
          'change',
          () => {
            if (settingsSelect.value) {
              lastPersisted.value = settingsSelect.value;
            }
          },
          true,
        );
      }
    }

    for (const dialog of document.querySelectorAll<HTMLElement>('dialog.lw-onb-dialog')) {
      enhanceOnboardingRadioModal(dialog);
    }
    for (const ucSelect of document.querySelectorAll<HTMLSelectElement>('select.uc-ring-select')) {
      enhanceUpdateCenterSelect(ucSelect, lastPersisted);
    }
  };

  const obs = new MutationObserver(scan);
  obs.observe(document.documentElement, { childList: true, subtree: true });
  scan();
  syncCurrentRingFromVersion();

  return () => obs.disconnect();
}


export const PURELUKER_INJECTIONS_DOC_ZH = 'https://github.com/jiozhaoyue/PureLuker/blob/main/docs/pl-injections.md';
export const PURELUKER_INJECTIONS_DOC_EN = 'https://github.com/jiozhaoyue/PureLuker/blob/main/docs/pl-injections.en.md';

export interface WhatsNewSectionLike {
  version?: string | null;
  heading?: string;
  date?: string | null;
  markdown?: string;
  body?: string;
  source?: string;
}

export interface WhatsNewPayloadLike {
  show?: boolean;
  sections?: WhatsNewSectionLike[];
  [key: string]: unknown;
}

/**
 * 在上游 Luker `/api/users/whats-new` 响应中前置注入 PureLuker 专属说明与注入清单文档链接。
 * 幂等：重复调用不会重复插入。
 */
export function augmentWhatsNewPayload<T extends WhatsNewPayloadLike>(
  payload: T,
  opts: { plVersion?: string; locale?: string } = {},
): T {
  if (!payload || typeof payload !== 'object') return payload;
  if (!Array.isArray(payload.sections)) return payload;
  if (payload.sections.some((s) => s && s.source === 'pureluker')) return payload;

  const isZh = typeof opts.locale === 'string'
    ? opts.locale.toLowerCase().startsWith('zh')
    : tLocale('zh', 'en') === 'zh';
  const ver = String(opts.plVersion || '').trim();
  const docUrl = isZh ? PURELUKER_INJECTIONS_DOC_ZH : PURELUKER_INJECTIONS_DOC_EN;

  const heading = isZh
    ? `PureLuker 注入层${ver ? ` (${ver})` : ''}`
    : `PureLuker Injection Layer${ver ? ` (${ver})` : ''}`;

  const body = isZh
    ? [
      '- 纯前端虚拟后端 + IndexedDB / OPFS 持久化与恢复点，免 Node 后端运行。',
      '- 注入 `pages-auto` / `local-fs` 更新渠道、动态品牌链接与 `smart-fetch` CORS 适配。',
      '- 首启自动屏蔽本地 `localhost:7860` SD 探测并补齐局域网 HTTP `crypto.randomUUID`。',
      `- 完整注入与补丁清单：[docs/pl-injections.md](${docUrl})`,
    ].join('\n')
    : [
      '- Pure-frontend virtual backend with IndexedDB / OPFS persistence and recovery points.',
      '- Injects `pages-auto` / `local-fs` update rings, declarative brand links, and `smart-fetch` CORS transport.',
      '- Suppresses first-run `localhost:7860` SD probe and polyfills `crypto.randomUUID` on LAN HTTP.',
      `- Full injection inventory: [docs/pl-injections.en.md](${docUrl})`,
    ].join('\n');

  const plSection: WhatsNewSectionLike = {
    version: ver || 'PureLuker',
    heading,
    date: null,
    markdown: body,
    body,
    source: 'pureluker',
  };

  return {
    ...payload,
    sections: [plSection, ...payload.sections],
  };
}
