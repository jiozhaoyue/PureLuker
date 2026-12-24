import type { GenerationTransportState } from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';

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
  transportState?: GenerationTransportState;
  remoteClient?: RemoteBackendClient;
}

export class BridgeClient {
  private readonly directFetch: typeof fetch;
  private readonly getBridge: () => AIStudioBridgeClient | null;
  private readonly transportState?: GenerationTransportState;
  private readonly remoteClient?: RemoteBackendClient;

  constructor(options: BridgeClientOptions = {}) {
    this.directFetch = options.directFetch ?? ((...args) => globalThis.fetch(...args));
    this.getBridge = options.getBridge ?? (() => globalThis.__AISTUDIO_BRIDGE__ ?? null);
    this.transportState = options.transportState;
    this.remoteClient = options.remoteClient;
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

    const baseUrl = (payload.custom_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const apiKey =
      payload.api_key ||
      secrets.api_key_custom ||
      secrets.api_key_openai ||
      secrets.api_key_openrouter ||
      '';

    const requestBody = JSON.stringify({
      model: payload.model || 'gpt-4o-mini',
      messages: payload.messages || [],
      temperature: payload.temperature,
      top_p: payload.top_p,
      max_tokens: payload.max_tokens,
      stream: Boolean(payload.stream),
    });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    // Remote Backend Proxy mode (PureTavern / PureLuker v1 protocol)
    if (this.transportState?.mode === 'remote' && this.remoteClient) {
      if (!this.transportState.getConnectedRemote()) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'PureLuker: Remote backend mode is active but not connected. Open Backend Config and connect first.',
              code: 'REMOTE_BACKEND_NOT_CONNECTED',
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      try {
        return await this.remoteClient.sendProxy(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: requestBody,
          signal,
        });
      } catch (err) {
        return new Response(
          JSON.stringify({
            error: {
              message: err instanceof Error ? err.message : 'Remote backend proxy request failed.',
              code: 'REMOTE_BACKEND_ERROR',
            },
          }),
          { status: 502, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    const bridge = this.getBridge();
    const useBridge =
      payload.chat_completion_source === 'aistudio_bridge' ||
      payload.provider === 'aistudio_bridge' ||
      (!payload.custom_url && !secrets.api_key_openai && !secrets.api_key_makersuite && this.hasBridge());

    if (useBridge && bridge) {
      return bridge.chatCompletions(payload, { signal });
    }

    if (!apiKey && !payload.custom_url) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'PureLuker: No AIStudioBridge detected, no Remote Backend connected, and no API key configured.',
            code: 'NO_UPSTREAM_PROVIDER',
            docsUrl: './docs/#unavailable-features',
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return this.directFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: requestBody,
      signal,
    });
  }
}
