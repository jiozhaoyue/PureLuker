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

export interface GenerationClientOptions {
  directFetch?: typeof fetch;
  transportState?: GenerationTransportState;
  remoteClient?: RemoteBackendClient;
}

/**
 * Standard OpenAI-compatible generation client matching native Luker/ST behavior:
 * - Frontend mode: direct fetch to the configured CORS-enabled endpoint
 * - Remote mode: forwards the exact HTTP request through a PT/PL v1 proxy
 */
export class GenerationClient {
  private readonly directFetch: typeof fetch;
  private readonly transportState?: GenerationTransportState;
  private readonly remoteClient?: RemoteBackendClient;

  constructor(options: GenerationClientOptions = {}) {
    this.directFetch = options.directFetch ?? ((...args) => globalThis.fetch(...args));
    this.transportState = options.transportState;
    this.remoteClient = options.remoteClient;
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
      secrets.api_key_makersuite ||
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

    if (this.transportState?.mode === 'remote' && this.remoteClient) {
      if (!this.transportState.getConnectedRemote()) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'PureLuker: Remote proxy mode is active but not connected. Open transport settings and connect first.',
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

    if (!apiKey && !payload.custom_url) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'PureLuker: No API key or custom OpenAI-compatible URL configured.',
            code: 'NO_UPSTREAM_PROVIDER',
            docsUrl: './docs/#modes',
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
