/**
 * Lightweight locale helper synchronized with Luker / SillyTavern's `localStorage.language` setting.
 */
export function getActiveLocale(): string {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('language') : null;
    if (stored && stored.trim()) return stored.trim().toLowerCase();
  } catch {
    // ignore storage access errors
  }
  try {
    const docLang = typeof document !== 'undefined' ? document.documentElement?.lang : '';
    if (docLang && docLang.trim()) return docLang.trim().toLowerCase();
  } catch {
    // ignore
  }
  try {
    const navLang = typeof navigator !== 'undefined' ? navigator.language : '';
    if (navLang && navLang.trim()) return navLang.trim().toLowerCase();
  } catch {
    // ignore
  }
  return 'en';
}

export function isZhLocale(): boolean {
  return getActiveLocale().startsWith('zh');
}

export function tLocale(zh: string, en: string): string {
  return isZhLocale() ? zh : en;
}
