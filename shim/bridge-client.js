/**
 * PureLuker LLM Transport Client.
 * Routes chat completion requests to:
 *   1. AIStudioBridge (window.__AISTUDIO_BRIDGE__ injected by userscript/MV3 extension)
 *   2. Direct browser fetch to OpenAI-compatible / Gemini endpoints when API key is configured.
 */

export class BridgeClient {
  constructor(options = {}) {
    this.directFetch = options.directFetch || ((...args) => globalThis.fetch(...args));
    this.getBridge = options.getBridge || (() => globalThis.__AISTUDIO_BRIDGE__ || null);
  }

  hasBridge() {
    const b = this.getBridge();
    return Boolean(b && typeof b.chatCompletions === 'function');
  }

  async generateChatCompletion(payload, { signal, secrets = {} } = {}) {
    const bridge = this.getBridge();
    const useBridge =
      payload?.chat_completion_source === 'aistudio_bridge' ||
      payload?.provider === 'aistudio_bridge' ||
      (!payload?.custom_url && !secrets.api_key_openai && !secrets.api_key_makersuite && this.hasBridge());

    if (useBridge && bridge) {
      return bridge.chatCompletions(payload, { signal });
    }

    const baseUrl = (payload?.custom_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey =
      payload?.api_key ||
      secrets.api_key_custom ||
      secrets.api_key_openai ||
      secrets.api_key_openrouter ||
      '';

    if (!apiKey && !payload?.custom_url) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'PureLuker: No AIStudioBridge detected and no API key configured. Install AIStudioBridge or set a Custom/OpenAI API key.',
            code: 'NO_UPSTREAM_PROVIDER',
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const body = {
      model: payload.model || 'gpt-4o-mini',
      messages: payload.messages || [],
      temperature: payload.temperature,
      top_p: payload.top_p,
      max_tokens: payload.max_tokens,
      stream: Boolean(payload.stream),
    };

    return this.directFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }
}
