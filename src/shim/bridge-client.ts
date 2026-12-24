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

/**
 * Site-agnostic companion bridge contract.
 * Any optional userscript, MV3 extension, or local helper may mount
 * `window.__PURELUKER_BRIDGE__` to supply CORS-free fetch, cross-tab relay,
 * or desktop keep-alive assistance without bundling Luker UI into the extension.
 */
export interface PureLukerBridge {
  readonly protocolVersion?: number;
  readonly name?: string;
  readonly capabilities?: readonly string[];
  chatCompletions(
    payload: ChatCompletionPayload,
    options?: { signal?: AbortSignal },
  ): Promise<Response>;
  fetch?(input: string, init?: RequestInit): Promise<Response>;
  ping?(timeoutMs?: number): Promise<{ ready: boolean; host?: string; capabilities?: string[] }>;
}

declare global {
  interface Window {
    __PURELUKER_BRIDGE__?: PureLukerBridge;
  }
  var __PURELUKER_BRIDGE__: PureLukerBridge | undefined;
}

export interface BridgeClientOptions {
  directFetch?: typeof fetch;
  getBridge?: () => PureLukerBridge | null;
  transportState?: GenerationTransportState;
  remoteClient?: RemoteBackendClient;
}

export class BridgeClient {
  private readonly directFetch: typeof fetch;
  private readonly getBridge: () => PureLukerBridge | null;
  private readonly transportState?: GenerationTransportState;
  private readonly remoteClient?: RemoteBackendClient;

  constructor(options: BridgeClientOptions = {}) {
    this.directFetch = options.directFetch ?? ((...args) => globalThis.fetch(...args));
    this.getBridge = options.getBridge ?? (() => globalThis.__PURELUKER_BRIDGE__ ?? null);
    this.transportState = options.transportState;
    this.remoteClient = options.remoteClient;
  }

  hasBridge(): boolean {
    const bridge = this.getBridge();
    return Boolean(bridge && typeof bridge.chatCompletions === 'function');
  }

  getBridgeInfo(): { connected: boolean; name: string | null; capabilities: string[] } {
    const bridge = this.getBridge();
    if (!bridge || typeof bridge.chatCompletions !== 'function') {
      return { connected: false, name: null, capabilities: [] };
    }
    return {
      connected: true,
      name: bridge.name ?? 'generic-bridge',
      capabilities: Array.isArray(bridge.capabilities) ? [...bridge.capabilities] : ['chatCompletions'],
    };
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

    const mode = this.transportState?.mode ?? 'frontend';

    // 1. Remote Backend Proxy mode (PureTavern / PureLuker v1 protocol)
    if (mode === 'remote' && this.remoteClient) {
      if (!this.transportState?.getConnectedRemote()) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'PureLuker: Remote backend proxy mode is active but not connected. Open transport settings and connect first.',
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

    // 2. Generic Bridge mode (optional userscript / extension implementing window.__PURELUKER_BRIDGE__)
    const bridge = this.getBridge();
    const forceBridge =
      mode === 'bridge' ||
      payload.chat_completion_source === 'pureluker_bridge' ||
      payload.provider === 'pureluker_bridge';

    if (forceBridge) {
      if (!bridge || typeof bridge.chatCompletions !== 'function') {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'PureLuker: Bridge mode is selected, but no window.__PURELUKER_BRIDGE__ provider is mounted.',
              code: 'BRIDGE_NOT_MOUNTED',
              docsUrl: './docs/#bridge-protocol',
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return bridge.chatCompletions(payload, { signal });
    }

    // Opportunistic bridge fallback in frontend mode when no API key/custom URL is provided
    if (bridge && typeof bridge.chatCompletions === 'function' && !apiKey && !payload.custom_url) {
      return bridge.chatCompletions(payload, { signal });
    }

    // 3. CORS-free fetch via mounted bridge when available, otherwise direct browser fetch
    if (!apiKey && !payload.custom_url) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              'PureLuker: No API key configured, no Remote Backend Proxy connected, and no generic Bridge mounted.',
            code: 'NO_UPSTREAM_PROVIDER',
            docsUrl: './docs/#modes',
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (bridge && typeof bridge.fetch === 'function') {
      return bridge.fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: requestBody,
        signal,
      });
    }

    return this.directFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: requestBody,
      signal,
    });
  }
}
