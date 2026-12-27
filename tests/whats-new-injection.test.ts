import { describe, expect, it } from 'vitest';
import {
  augmentWhatsNewPayload,
  PURELUKER_INJECTIONS_DOC_EN,
  PURELUKER_INJECTIONS_DOC_ZH,
  type WhatsNewPayloadLike,
} from '../src/shim/update-center-adapter.js';

describe("PureLuker What's New injection", () => {
  it('prepends PureLuker section with zh docs link and preserves upstream sections', () => {
    const upstream: WhatsNewPayloadLike = {
      show: true,
      currentVersion: '2.8.0',
      sections: [{ version: '2.8.0', heading: '2.8.0', markdown: '- Upstream feature' }],
    };
    const out = augmentWhatsNewPayload(upstream, { plVersion: '0.1.0-rc.3', locale: 'zh-CN' });
    expect(out.sections).toHaveLength(2);
    expect(out.sections?.[0]?.source).toBe('pureluker');
    expect(out.sections?.[0]?.markdown).toContain(PURELUKER_INJECTIONS_DOC_ZH);
    expect(out.sections?.[1]?.version).toBe('2.8.0');
  });

  it('uses English doc link for en locale and stays idempotent', () => {
    const upstream: WhatsNewPayloadLike = {
      show: true,
      sections: [{ version: '2.8.0', markdown: '- Upstream' }],
    };
    const once = augmentWhatsNewPayload(upstream, { plVersion: '0.1.0-rc.3', locale: 'en-US' });
    const twice = augmentWhatsNewPayload(once, { plVersion: '0.1.0-rc.3', locale: 'en-US' });
    expect(twice.sections).toHaveLength(2);
    expect(twice.sections?.[0]?.markdown).toContain(PURELUKER_INJECTIONS_DOC_EN);
  });

  it('passes through payloads without sections array', () => {
    const payload: WhatsNewPayloadLike = { show: false };
    expect(augmentWhatsNewPayload(payload)).toEqual({ show: false });
  });
});
