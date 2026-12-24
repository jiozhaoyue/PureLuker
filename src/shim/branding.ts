const BRAND_TITLE = 'PureLuker';

const PROTECTED_URL_OR_TOKEN_RE = /(https?:\/\/[^\s"'<>]+|git@[^\s"'<>]+|\bgithub\.com\/[^\s"'<>]+)/gi;
const BRAND_WORD_RE = /\bLuker\b/g;

/**
 * Replace standalone display references to "Luker" with "PureLuker" while
 * preserving URLs, repository links, and already-branded "PureLuker" tokens.
 */
export function replaceBrandInText(input: string): string {
  if (!input || !input.includes('Luker')) return input;

  const placeholders: string[] = [];
  const masked = input.replace(PROTECTED_URL_OR_TOKEN_RE, (match) => {
    const id = placeholders.push(match) - 1;
    return `\u0000__PL_URL_${id}__\u0000`;
  });

  const replaced = masked
    .replace(/\bPureLuker\b/g, '\u0000__PL_SELF__\u0000')
    .replace(BRAND_WORD_RE, BRAND_TITLE)
    .replace(/\u0000__PL_SELF__\u0000/g, BRAND_TITLE);

  return replaced.replace(/\u0000__PL_URL_(\d+)__\u0000/g, (_m, idx) => placeholders[Number(idx)] ?? '');
}

/**
 * Recursively replace brand mentions inside i18n locale JSON values
 * without mutating object keys or code identifiers.
 */
export function replaceBrandInLocaleObject<T>(value: T): T {
  if (typeof value === 'string') {
    return replaceBrandInText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceBrandInLocaleObject(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = replaceBrandInLocaleObject(v);
    }
    return out as T;
  }
  return value;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'INPUT']);

function rebrandTextNode(node: Text): void {
  const parentTag = node.parentElement?.tagName;
  if (parentTag && SKIP_TAGS.has(parentTag)) return;
  const val = node.nodeValue;
  if (!val || !val.includes('Luker')) return;
  const next = replaceBrandInText(val);
  if (next !== val) node.nodeValue = next;
}

function rebrandElementSubtree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    rebrandTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (SKIP_TAGS.has(el.tagName)) return;

  for (const attr of ['title', 'placeholder', 'aria-label']) {
    const raw = el.getAttribute(attr);
    if (raw && raw.includes('Luker')) {
      const next = replaceBrandInText(raw);
      if (next !== raw) el.setAttribute(attr, next);
    }
  }

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode();
  while (cur) {
    rebrandTextNode(cur as Text);
    cur = walker.nextNode();
  }
}

export function installDynamicBranding(): void {
  if (typeof document === 'undefined') return;

  const ensureTitle = () => {
    if (!document.title) {
      document.title = BRAND_TITLE;
      return;
    }
    const next = replaceBrandInText(document.title);
    if (next !== document.title) document.title = next;
  };

  ensureTitle();
  if (document.body) rebrandElementSubtree(document.body);

  if (typeof MutationObserver === 'undefined') return;

  const titleEl = document.querySelector('title');
  if (titleEl) {
    const titleObs = new MutationObserver(ensureTitle);
    titleObs.observe(titleEl, { childList: true, characterData: true, subtree: true });
  }

  const bodyObs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'characterData') {
        if (m.target.nodeType === Node.TEXT_NODE) rebrandTextNode(m.target as Text);
      } else {
        for (const node of m.addedNodes) {
          rebrandElementSubtree(node);
        }
      }
    }
  });
  bodyObs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
}
