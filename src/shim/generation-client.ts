import type { GenerationTransportState } from './transport-state.js';
import type { RemoteBackendClient } from './remote-backend-client.js';

export interface ChatCompletionPayload {
  chat_completion_source?: string;
  provider?: string;
  custom_url?: string;
  api_key?: string;
  model?: string;
  messages?: Array<{ role: string; content: unknown; [key: string]: unknown }>;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  min_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  stop?: string | string[];
  seed?: number;
  n?: number;
  tools?: unknown[];
  tool_choice?: unknown;
  parallel_tool_calls?: boolean;
  response_format?: unknown;
  reasoning_effort?: string;
  stream?: boolean;
  stream_options?: unknown;
  logit_bias?: Record<string, number>;
  user?: string;
  generation_id?: string;
  [key: string]: unknown;
}

export interface GenerationClientOptions {
  directFetch?: typeof fetch;
  transportState?: GenerationTransportState;
  remoteClient?: RemoteBackendClient;
  onStreamStart?: () => void;
  onStreamEnd?: () => void;
}

const FORWARDED_OPENAI_FIELDS = [
  'temperature',
  'top_p',
  'top_k',
  'min_p',
  'max_tokens',
  'max_completion_tokens',
  'frequency_penalty',
  'presence_penalty',
  'repetition_penalty',
  'stop',
  'seed',
  'n',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
  'response_format',
  'reasoning_effort',
  'stream_options',
  'logit_bias',
  'user',
] as const;

/**
 * Standard OpenAI-compatible generation client matching native Luker/ST behavior:
 * - Frontend mode: direct fetch to the configured CORS-enabled endpoint
 * - Remote mode: forwards the exact HTTP request through a PT/PL v1 proxy
 */
export class GenerationClient {
  private readonly directFetch: typeof fetch;
  private readonly transportState?: GenerationTransportState;
  private readonly remoteClient?: RemoteBackendClient;
  private readonly onStreamStart?: () => void;
  private readonly onStreamEnd?: () => void;

  constructor(options: GenerationClientOptions = {}) {
    this.directFetch = options.directFetch ?? ((...args) => globalThis.fetch(...args));
    this.transportState = options.transportState;
    this.remoteClient = options.remoteClient;
    this.onStreamStart = options.onStreamStart;
    this.onStreamEnd = options.onStreamEnd;
  }

  async generateChatCompletion(
    payload: ChatCompletionPayload,
    options: { signal?: AbortSignal; secrets?: Record<string, string> } = {},
  ): Promise<Response> {
    const { signal, secrets = {} } = options;

    const source = String(payload.chat_completion_source || payload.provider || '').toLowerCase();
    const isGoogleSource = source === 'makersuite' || source === 'google' || source === 'gemini';
    const isVertexSource = source === 'vertexai' || source === 'vertex';
    const defaultBaseUrl = isGoogleSource
      ? 'https://generativelanguage.googleapis.com/v1beta/openai'
      : 'https://api.openai.com/v1';
    const baseUrl = (payload.custom_url || defaultBaseUrl).replace(/\/+$/, '');
    const apiKey =
      payload.api_key ||
      (isGoogleSource ? secrets.api_key_makersuite : '') ||
      (isVertexSource ? secrets.api_key_vertexai : '') ||
      secrets.api_key_custom ||
      secrets.api_key_openai ||
      secrets.api_key_openrouter ||
      secrets.api_key_makersuite ||
      '';

    if (isVertexSource && !payload.custom_url) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'PureLuker: Vertex AI requires an OpenAI-compatible endpoint URL (e.g. a Vertex PayGo bridge or regional endpoint with CORS/bridge). Configure custom_url or switch to a supported bridge.',
            code: 'VERTEX_ENDPOINT_REQUIRED',
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const bodyObj: Record<string, unknown> = {
      model: payload.model || 'gpt-4o-mini',
      messages: payload.messages || [],
      stream: Boolean(payload.stream),
    };
    for (const key of FORWARDED_OPENAI_FIELDS) {
      if (payload[key] !== undefined && payload[key] !== null) {
        bodyObj[key] = payload[key];
      }
    }
    const requestBody = JSON.stringify(bodyObj);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const wrapStreamLifecycle = (res: Response): Response => {
      if (!payload.stream || !res.body) return res;
      this.onStreamStart?.();
      const reader = res.body.getReader();
      let finished = false;
      const doneOnce = () => {
        if (finished) return;
        finished = true;
        this.onStreamEnd?.();
      };
      const wrapped = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { value, done } = await reader.read();
            if (done) {
              doneOnce();
              controller.close();
              return;
            }
            if (value) controller.enqueue(value);
          } catch (err) {
            doneOnce();
            controller.error(err);
          }
        },
        async cancel(reason) {
          doneOnce();
          try { await reader.cancel(reason); } catch {}
        },
      });
      return new Response(wrapped, { status: res.status, statusText: res.statusText, headers: res.headers });
    };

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
        return wrapStreamLifecycle(await this.remoteClient.sendProxy(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: requestBody,
          signal,
        }));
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

    return wrapStreamLifecycle(await this.directFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: requestBody,
      signal,
    }));
  }
}
