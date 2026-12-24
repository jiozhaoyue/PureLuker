export const GENERATION_TRANSPORT_MODES = ['frontend', 'remote'] as const;

export type GenerationTransportMode = (typeof GENERATION_TRANSPORT_MODES)[number];
export type RemoteBackendConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface GenerationTransportSnapshot {
  mode: GenerationTransportMode;
  remote: {
    url: string;
    key: string;
    status: RemoteBackendConnectionStatus;
    error: string | null;
    protocol: string | null;
  };
}

export interface RemoteConnectionAttempt {
  revision: number;
  url: string;
  key: string;
}

export interface ConnectedRemoteBackend {
  revision: number;
  baseUrl: URL;
  key: string;
  protocol: string;
}

type TransportListener = (snapshot: GenerationTransportSnapshot) => void;

const STORAGE_KEY_MODE = 'pureluker.transport.mode';
const STORAGE_KEY_URL = 'pureluker.transport.remoteUrl';

function safeReadStorage(key: string): string {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem(key) ?? '') : '';
  } catch {
    return '';
  }
}

function safeWriteStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export class GenerationTransportState {
  #mode: GenerationTransportMode = 'frontend';
  #remoteUrl = '';
  #remoteKey = '';
  #remoteStatus: RemoteBackendConnectionStatus = 'disconnected';
  #remoteError: string | null = null;
  #remoteProtocol: string | null = null;
  #remoteRevision = 0;
  #connectedRemote: ConnectedRemoteBackend | null = null;
  readonly #listeners = new Set<TransportListener>();

  constructor(options: { restorePersisted?: boolean } = {}) {
    if (options.restorePersisted) {
      const savedMode = safeReadStorage(STORAGE_KEY_MODE);
      if (savedMode === 'remote' || savedMode === 'frontend') {
        this.#mode = savedMode;
      }
      this.#remoteUrl = safeReadStorage(STORAGE_KEY_URL);
    }
  }

  get mode(): GenerationTransportMode {
    return this.#mode;
  }

  get snapshot(): GenerationTransportSnapshot {
    return {
      mode: this.#mode,
      remote: {
        url: this.#remoteUrl,
        key: this.#remoteKey,
        status: this.#remoteStatus,
        error: this.#remoteError,
        protocol: this.#remoteProtocol,
      },
    };
  }

  setMode(mode: GenerationTransportMode): void {
    if (this.#mode === mode) return;
    this.#mode = mode;
    safeWriteStorage(STORAGE_KEY_MODE, mode);
    this.#emit();
  }

  updateRemoteConfig(url: string, key: string): void {
    if (this.#remoteUrl === url && this.#remoteKey === key) return;
    this.#remoteUrl = url;
    this.#remoteKey = key;
    this.#remoteRevision += 1;
    this.#connectedRemote = null;
    this.#remoteStatus = 'disconnected';
    this.#remoteError = null;
    this.#remoteProtocol = null;
    safeWriteStorage(STORAGE_KEY_URL, url.trim());
    this.#emit();
  }

  beginRemoteConnection(): RemoteConnectionAttempt {
    this.#connectedRemote = null;
    this.#remoteStatus = 'connecting';
    this.#remoteError = null;
    this.#emit();
    return {
      revision: this.#remoteRevision,
      url: this.#remoteUrl,
      key: this.#remoteKey,
    };
  }

  completeRemoteConnection(
    attempt: RemoteConnectionAttempt,
    baseUrl: URL,
    key: string,
    protocol: string,
  ): boolean {
    if (attempt.revision !== this.#remoteRevision) return false;
    this.#connectedRemote = {
      revision: attempt.revision,
      baseUrl: new URL(baseUrl),
      key,
      protocol,
    };
    this.#remoteStatus = 'connected';
    this.#remoteError = null;
    this.#remoteProtocol = protocol;
    this.#emit();
    return true;
  }

  failRemoteConnection(revision: number, message: string): boolean {
    if (revision !== this.#remoteRevision) return false;
    this.#connectedRemote = null;
    this.#remoteStatus = 'error';
    this.#remoteError = message;
    this.#remoteProtocol = null;
    this.#emit();
    return true;
  }

  getConnectedRemote(): ConnectedRemoteBackend | null {
    if (!this.#connectedRemote || this.#remoteStatus !== 'connected') return null;
    return {
      revision: this.#connectedRemote.revision,
      baseUrl: new URL(this.#connectedRemote.baseUrl),
      key: this.#connectedRemote.key,
      protocol: this.#connectedRemote.protocol,
    };
  }

  subscribe(listener: TransportListener): () => void {
    this.#listeners.add(listener);
    listener(this.snapshot);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    const snap = this.snapshot;
    for (const listener of this.#listeners) listener(snap);
  }
}
