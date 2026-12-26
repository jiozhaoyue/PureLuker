import { describe, it, expect } from 'vitest';
import { HOST_MODE_STORAGE_KEY } from '../src/shim/host-mode.js';
import {
  CORS_PROXY_KEY_STORAGE_KEY,
  CORS_PROXY_URL_STORAGE_KEY,
  DEFAULT_HOST_SETTINGS,
  HOST_SETTINGS_STORAGE_KEY,
  decodeSettingsHash,
  encodeSettingsHash,
  isOriginAllowed,
  normalizeInstanceUrl,
  parseAllowedOriginsText,
  readHostSettings,
  writeHostSettings,
} from '../src/shim/host-settings.js';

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

describe('unified host-settings schema & storage sync', () => {
  it('normalizes instance URLs and rejects unsafe schemes', () => {
    expect(normalizeInstanceUrl('https://example.com/pl?foo=1#bar')).toBe('https://example.com/pl/');
    expect(normalizeInstanceUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080/');
    expect(normalizeInstanceUrl('javascript:alert(1)')).toBe(DEFAULT_HOST_SETTINGS.instanceUrl);
    expect(normalizeInstanceUrl('not a url')).toBe(DEFAULT_HOST_SETTINGS.instanceUrl);
  });

  it('parses, normalizes, deduplicates, and matches allowed origins', () => {
    const origins = parseAllowedOriginsText('http://127.0.0.1:8000/\nhttps://st.example.com/app;127.0.0.1:8000,ftp://bad.host');
    expect(origins).toEqual(['http://127.0.0.1:8000', 'https://st.example.com']);
    expect(isOriginAllowed('http://127.0.0.1:8000/foo', origins)).toBe(true);
    expect(isOriginAllowed('https://other.example.com', origins)).toBe(false);
    expect(isOriginAllowed('chrome://settings', origins)).toBe(false);
  });

  it('reuses legacy host_mode and cors_proxy keys on read/write and clears empty values', () => {
    const storage = memoryStorage({
      [HOST_MODE_STORAGE_KEY]: 'host',
      [CORS_PROXY_URL_STORAGE_KEY]: 'https://proxy.example.com',
      [CORS_PROXY_KEY_STORAGE_KEY]: 'secret-1',
    });
    const loaded = readHostSettings(storage);
    expect(loaded.hostMode).toBe('host');
    expect(loaded.proxyUrl).toBe('https://proxy.example.com');
    expect(loaded.proxyKey).toBe('secret-1');
    expect(loaded.allowedOrigins).toEqual(DEFAULT_HOST_SETTINGS.allowedOrigins);

    const saved = writeHostSettings(
      {
        ...loaded,
        hostMode: 'pure',
        proxyUrl: '',
        proxyKey: '',
        allowedOrigins: ['http://localhost:9000'],
      },
      storage,
    );
    expect(saved.hostMode).toBe('pure');
    expect(storage.getItem(HOST_MODE_STORAGE_KEY)).toBe('pure');
    expect(storage.getItem(CORS_PROXY_URL_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(CORS_PROXY_KEY_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(storage.getItem(HOST_SETTINGS_STORAGE_KEY) || '{}').allowedOrigins).toEqual([
      'http://localhost:9000',
    ]);
  });

  it('round-trips settings via URL hash safely and rejects malformed payloads', () => {
    const original = {
      schemaVersion: 1,
      instanceUrl: 'https://jiozhaoyue.github.io/PureLuker/',
      hostMode: 'host' as const,
      allowedOrigins: ['http://127.0.0.1:8000', 'https://luker.local:8443'],
      proxyUrl: 'https://proxy.local',
      proxyKey: '钥匙-UTF8',
    };
    const hash = encodeSettingsHash(original);
    expect(hash.startsWith('#pl-settings=')).toBe(true);
    expect(decodeSettingsHash(hash)).toEqual(original);
    expect(decodeSettingsHash('#other=123')).toBeNull();
    expect(decodeSettingsHash('#pl-settings=%%%invalid%%%')).toBeNull();
  });
});
