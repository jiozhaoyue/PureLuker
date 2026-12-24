import { describe, it, expect } from 'vitest';
import {
  HOST_MODE_STORAGE_KEY,
  createHostController,
  resolveAssetBaseUrl,
  resolveHostMode,
  resolveJustBashUrl,
} from '../src/shim/host-mode.js';
import { replaceBrandInText } from '../src/shim/branding.js';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('parasitic host-mode & multi-target helpers', () => {
  it('resolves host mode with query escape hatch overriding localStorage', () => {
    const storage = memoryStorage({ [HOST_MODE_STORAGE_KEY]: 'pure' });
    expect(resolveHostMode('?pureluker=host', storage)).toBe('host');
    expect(resolveHostMode('?pureluker=off', storage)).toBe('host');
    expect(resolveHostMode('', storage)).toBe('pure');
    storage.setItem(HOST_MODE_STORAGE_KEY, 'host');
    expect(resolveHostMode('', storage)).toBe('host');
    expect(resolveHostMode('?pureluker=pure', storage)).toBe('pure');
    expect(resolveHostMode('', memoryStorage())).toBe('pure');
  });

  it('automatically derives just-bash.browser.js URL next to the shim script', () => {
    const base = resolveAssetBaseUrl('https://cdn.example.com/assets/pure-shim.js?v=1', 'http://127.0.0.1:8000/');
    expect(base).toBe('https://cdn.example.com/assets/');
    expect(resolveJustBashUrl(null, base)).toBe('https://cdn.example.com/assets/just-bash.browser.js');
    expect(resolveJustBashUrl('https://custom.local/jb.js', base)).toBe('https://custom.local/jb.js');
    expect(resolveJustBashUrl('', '', '/PureLuker/')).toBe('/PureLuker/just-bash.browser.js');
  });

  it('persists toggle mode, strips escape param, and reloads', () => {
    const storage = memoryStorage({ [HOST_MODE_STORAGE_KEY]: 'pure' });
    let replacedUrl = '';
    let reloaded = false;
    const ctrl = createHostController({
      mode: 'pure',
      assetBase: 'http://127.0.0.1:8000/pl/',
      justBashUrl: 'http://127.0.0.1:8000/pl/just-bash.browser.js',
      storage,
      getHref: () => 'http://127.0.0.1:8000/?pureluker=host&tab=1',
      replaceUrl: (next) => {
        replacedUrl = next;
      },
      reload: () => {
        reloaded = true;
      },
    });
    ctrl.toggle();
    expect(storage.getItem(HOST_MODE_STORAGE_KEY)).toBe('host');
    expect(replacedUrl).toBe('http://127.0.0.1:8000/?tab=1');
    expect(reloaded).toBe(true);
  });

  it('rebrands both Luker and SillyTavern while preserving upstream URLs', () => {
    expect(replaceBrandInText('Welcome to Luker (https://github.com/funnycups/Luker)', 'Luker', 'PureLuker')).toBe(
      'Welcome to PureLuker (https://github.com/funnycups/Luker)',
    );
    expect(
      replaceBrandInText(
        'SillyTavern docs: https://github.com/SillyTavern/SillyTavern',
        'SillyTavern',
        'PureTavern',
      ),
    ).toBe('PureTavern docs: https://github.com/SillyTavern/SillyTavern');
  });
});
