export interface ChatCompletionPayload {
  chat_completion_source?: string;
  provider?: string;
  custom_url?: string;
  api_key?: string;
  model?: string;
  messages?: Array<{ role: string; content: unknown }>;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stream?: boolean;
  generation_id?: string;
}

export interface AIStudioBridgeClient {
  chatCompletions(
    payload: ChatCompletionPayload,
    options?: { signal?: AbortSignal },
  ): Promise<Response>;
  ping?(timeoutMs?: number): Promise<{ ready: boolean; host?: string }>;
}

declare global {
  interface Window {
    __AISTUDIO_BRIDGE__?: AIStudioBridgeClient;
  }
  var __AISTUDIO_BRIDGE__: AIStudioBridgeClient | undefined;
}

export interface BridgeClientOptions {
  directFetch?: typeof fetch;
  getBridge?: () => AIStudioBridgeClient | null;
}

export class BridgeClient {
  private readonly directFetch: typeof fetch;
  private readonly getBridge: () => AIStudioBridgeClient | null;

  constructor(options: BridgeClientOptions = {}) {
    this.directFetch = options.directFetch ?? ((...args) => globalThis.fetch(...args));
    this.getBridge = options.getBridge ?? (() => globalThis.__AISTUDIO_BRIDGE__ ?? null);
  }

  hasBridge(): boolean {
    const bridge = this.getBridge();
    return Boolean(bridge && typeof bridge.chatCompletions === 'function');
  }

  async generateChatCompletion(
    payload: ChatCompletionPayload,
    options: { signal?: AbortSignal; secrets?: Record<string, string> } = {},
  ): Promise<Response> {
    const { signal, secrets = {} } = options;
    const bridge = this.getBridge();
    const useBridge =
      payload.chat_completion_source === 'aistudio_bridge' ||
      payload.provider === 'aistudio_bridge' ||
      (!payload.custom_url && !secrets.api_key_openai && !secrets.api_key_makersuite && this.hasBridge());

    if (useBridge && bridge) {
      return bridge.chatCompletions(payload, { signal });
    }

    const baseUrl = (payload.custom_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey =
      payload.api_key ||
      secrets.api_key_custom ||
      secrets.api_key_openai ||
      secrets.api_key_openrouter ||
      '';

    if (!apiKey && !payload.custom_url) {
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

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    return this.directFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: payload.model || 'gpt-4o-mini',
        messages: payload.messages || [],
        temperature: payload.temperature,
        top_p: payload.top_p,
        max_tokens: payload.max_tokens,
        stream: Boolean(payload.stream),
      }),
      signal,
    });
  }
}
