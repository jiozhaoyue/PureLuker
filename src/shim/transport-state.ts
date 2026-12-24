export const GENERATION_TRANSPORT_MODES = ['frontend', 'remote', 'native', 'bridge'] as const;

export type GenerationTransportMode = (typeof GENERATION_TRANSPORT_MODES)[number];
export type BackendConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface GenerationTransportSnapshot {
  mode: GenerationTransportMode;
  remote: {
    url: string;
    key: string;
    status: BackendConnectionStatus;
    error: string | null;
    protocol: string | null;
  };
  native: {
    url: string;
    token: string;
    status: BackendConnectionStatus;
    error: string | null;
    version: string | null;
  };
}

export interface RemoteConnectionAttempt {
  revision: number;
  url: string;
  key: string;
}

export interface NativeConnectionAttempt {
  revision: number;
  url: string;
  token: string;
}

export interface ConnectedRemoteBackend {
  revision: number;
  baseUrl: URL;
  key: string;
  protocol: string;
}

export interface ConnectedNativeBackend {
  revision: number;
  baseUrl: URL;
  token: string;
  version: string;
}

type TransportListener = (snapshot: GenerationTransportSnapshot) => void;

const STORAGE_KEY_MODE = 'pureluker.transport.mode';
const STORAGE_KEY_REMOTE_URL = 'pureluker.transport.remoteUrl';
const STORAGE_KEY_NATIVE_URL = 'pureluker.transport.nativeUrl';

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

function isValidMode(value: string): value is GenerationTransportMode {
  return (GENERATION_TRANSPORT_MODES as readonly string[]).includes(value);
}

export class GenerationTransportState {
  #mode: GenerationTransportMode = 'frontend';

  #remoteUrl = '';
  #remoteKey = '';
  #remoteStatus: BackendConnectionStatus = 'disconnected';
  #remoteError: string | null = null;
  #remoteProtocol: string | null = null;
  #remoteRevision = 0;
  #connectedRemote: ConnectedRemoteBackend | null = null;

  #nativeUrl = '';
  #nativeToken = '';
  #nativeStatus: BackendConnectionStatus = 'disconnected';
  #nativeError: string | null = null;
  #nativeVersion: string | null = null;
  #nativeRevision = 0;
  #connectedNative: ConnectedNativeBackend | null = null;

  readonly #listeners = new Set<TransportListener>();

  constructor(options: { restorePersisted?: boolean } = {}) {
    if (options.restorePersisted) {
      const savedMode = safeReadStorage(STORAGE_KEY_MODE);
      if (isValidMode(savedMode)) {
        this.#mode = savedMode;
      }
      this.#remoteUrl = safeReadStorage(STORAGE_KEY_REMOTE_URL);
      this.#nativeUrl = safeReadStorage(STORAGE_KEY_NATIVE_URL);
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
      native: {
        url: this.#nativeUrl,
        token: this.#nativeToken,
        status: this.#nativeStatus,
        error: this.#nativeError,
        version: this.#nativeVersion,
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
    safeWriteStorage(STORAGE_KEY_REMOTE_URL, url.trim());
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

  updateNativeConfig(url: string, token: string): void {
    if (this.#nativeUrl === url && this.#nativeToken === token) return;
    this.#nativeUrl = url;
    this.#nativeToken = token;
    this.#nativeRevision += 1;
    this.#connectedNative = null;
    this.#nativeStatus = 'disconnected';
    this.#nativeError = null;
    this.#nativeVersion = null;
    safeWriteStorage(STORAGE_KEY_NATIVE_URL, url.trim());
    this.#emit();
  }

  beginNativeConnection(): NativeConnectionAttempt {
    this.#connectedNative = null;
    this.#nativeStatus = 'connecting';
    this.#nativeError = null;
    this.#emit();
    return {
      revision: this.#nativeRevision,
      url: this.#nativeUrl,
      token: this.#nativeToken,
    };
  }

  completeNativeConnection(
    attempt: NativeConnectionAttempt,
    baseUrl: URL,
    token: string,
    version: string,
  ): boolean {
    if (attempt.revision !== this.#nativeRevision) return false;
    this.#connectedNative = {
      revision: attempt.revision,
      baseUrl: new URL(baseUrl),
      token,
      version,
    };
    this.#nativeStatus = 'connected';
    this.#nativeError = null;
    this.#nativeVersion = version;
    this.#emit();
    return true;
  }

  failNativeConnection(revision: number, message: string): boolean {
    if (revision !== this.#nativeRevision) return false;
    this.#connectedNative = null;
    this.#nativeStatus = 'error';
    this.#nativeError = message;
    this.#nativeVersion = null;
    this.#emit();
    return true;
  }

  getConnectedNative(): ConnectedNativeBackend | null {
    if (!this.#connectedNative || this.#nativeStatus !== 'connected') return null;
    return {
      revision: this.#connectedNative.revision,
      baseUrl: new URL(this.#connectedNative.baseUrl),
      token: this.#connectedNative.token,
      version: this.#connectedNative.version,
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
