import { Buffer } from "buffer";

export const VAULT_META_KEY = "__pureluker_vault_meta__";
export const VAULT_KEY_PREFIX = "enc:";
const VAULT_VERIFY_PLAINTEXT = "PURELUKER_VAULT_V1";
const PBKDF2_ITERATIONS = 210_000;

export interface VaultMetaRecord {
  path: typeof VAULT_META_KEY;
  kind: "vault-meta";
  version: 1;
  saltB64: string;
  iterations: number;
  wrappedSecretIvB64: string;
  wrappedSecretCtB64: string;
  verifyIvB64: string;
  verifyCtB64: string;
  createdAt: number;
  updatedAt: number;
}

export interface EncryptedEntryRecord {
  path: string;
  kind: "enc";
  iv: Uint8Array;
  ct: Uint8Array;
}

export interface PlaintextEntryPayload {
  path: string;
  kind: "file" | "dir" | "tombstone";
  bytes?: Uint8Array;
  mtimeMs: number;
  birthtimeMs: number;
}

export type VaultStatus = "disabled" | "locked" | "unlocked";

function getSubtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error("WebCrypto API (crypto.subtle) is unavailable in this environment");
  }
  return c.subtle;
}

function randomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function fromB64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function deriveKek(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function importNonExtractableDek(rawDek: Uint8Array): Promise<CryptoKey> {
  return getSubtle().importKey(
    "raw",
    rawDek as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export class VfsVault {
  private dek: CryptoKey | null = null;
  private keySalt: Uint8Array | null = null;
  private meta: VaultMetaRecord | null = null;
  private status: VaultStatus = "disabled";

  getStatus(): VaultStatus {
    return this.status;
  }

  getMeta(): VaultMetaRecord | null {
    return this.meta ? { ...this.meta } : null;
  }

  loadMeta(meta: VaultMetaRecord | null): void {
    this.meta = meta;
    if (!meta) {
      this.clearMemory();
      this.status = "disabled";
    } else if (!this.dek) {
      this.status = "locked";
    }
  }

  clearMemory(): void {
    this.dek = null;
    if (this.keySalt) {
      this.keySalt.fill(0);
      this.keySalt = null;
    }
    this.status = this.meta ? "locked" : "disabled";
  }

  async createNew(passphrase: string): Promise<VaultMetaRecord> {
    if (!passphrase || passphrase.length < 4) {
      throw new Error("Vault passphrase must be at least 4 characters");
    }
    const subtle = getSubtle();
    const secret = randomBytes(64);
    const rawDek = secret.slice(0, 32);
    const keySalt = secret.slice(32, 64);

    const salt = randomBytes(16);
    const kek = await deriveKek(passphrase, salt, PBKDF2_ITERATIONS);
    const wrapIv = randomBytes(12);
    const wrappedCt = new Uint8Array(
      await subtle.encrypt({ name: "AES-GCM", iv: wrapIv as BufferSource }, kek, secret as BufferSource),
    );
    const verifyIv = randomBytes(12);
    const verifyCt = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv: verifyIv as BufferSource },
        kek,
        new TextEncoder().encode(VAULT_VERIFY_PLAINTEXT),
      ),
    );

    const dekKey = await importNonExtractableDek(rawDek);
    rawDek.fill(0);
    secret.fill(0);

    const now = Date.now();
    const meta: VaultMetaRecord = {
      path: VAULT_META_KEY,
      kind: "vault-meta",
      version: 1,
      saltB64: toB64(salt),
      iterations: PBKDF2_ITERATIONS,
      wrappedSecretIvB64: toB64(wrapIv),
      wrappedSecretCtB64: toB64(wrappedCt),
      verifyIvB64: toB64(verifyIv),
      verifyCtB64: toB64(verifyCt),
      createdAt: now,
      updatedAt: now,
    };

    this.meta = meta;
    this.dek = dekKey;
    this.keySalt = keySalt;
    this.status = "unlocked";
    return meta;
  }

  private async unwrapSecret(passphrase: string, meta: VaultMetaRecord): Promise<Uint8Array> {
    const subtle = getSubtle();
    const salt = fromB64(meta.saltB64);
    const kek = await deriveKek(passphrase, salt, meta.iterations || PBKDF2_ITERATIONS);
    try {
      const verifyPlain = new Uint8Array(
        await subtle.decrypt(
          { name: "AES-GCM", iv: fromB64(meta.verifyIvB64) as BufferSource },
          kek,
          fromB64(meta.verifyCtB64) as BufferSource,
        ),
      );
      if (new TextDecoder().decode(verifyPlain) !== VAULT_VERIFY_PLAINTEXT) {
        throw new Error("Invalid vault passphrase");
      }
      const secret = new Uint8Array(
        await subtle.decrypt(
          { name: "AES-GCM", iv: fromB64(meta.wrappedSecretIvB64) as BufferSource },
          kek,
          fromB64(meta.wrappedSecretCtB64) as BufferSource,
        ),
      );
      if (secret.byteLength !== 64) {
        throw new Error("Corrupted vault envelope");
      }
      return secret;
    } catch {
      throw new Error("Invalid vault passphrase");
    }
  }

  async unlock(passphrase: string): Promise<void> {
    if (!this.meta) {
      throw new Error("Vault is not enabled");
    }
    const secret = await this.unwrapSecret(passphrase, this.meta);
    const rawDek = secret.slice(0, 32);
    const keySalt = secret.slice(32, 64);
    const dekKey = await importNonExtractableDek(rawDek);
    rawDek.fill(0);
    secret.fill(0);
    this.dek = dekKey;
    this.keySalt = keySalt;
    this.status = "unlocked";
  }

  async verifyPassphrase(passphrase: string): Promise<boolean> {
    if (!this.meta) return false;
    try {
      const secret = await this.unwrapSecret(passphrase, this.meta);
      secret.fill(0);
      return true;
    } catch {
      return false;
    }
  }

  async changePassphrase(oldPassphrase: string, newPassphrase: string): Promise<VaultMetaRecord> {
    if (!this.meta) {
      throw new Error("Vault is not enabled");
    }
    if (!newPassphrase || newPassphrase.length < 4) {
      throw new Error("New passphrase must be at least 4 characters");
    }
    const subtle = getSubtle();
    const secret = await this.unwrapSecret(oldPassphrase, this.meta);
    try {
      const salt = randomBytes(16);
      const newKek = await deriveKek(newPassphrase, salt, PBKDF2_ITERATIONS);
      const wrapIv = randomBytes(12);
      const wrappedCt = new Uint8Array(
        await subtle.encrypt({ name: "AES-GCM", iv: wrapIv as BufferSource }, newKek, secret as BufferSource),
      );
      const verifyIv = randomBytes(12);
      const verifyCt = new Uint8Array(
        await subtle.encrypt(
          { name: "AES-GCM", iv: verifyIv as BufferSource },
          newKek,
          new TextEncoder().encode(VAULT_VERIFY_PLAINTEXT),
        ),
      );
      const updated: VaultMetaRecord = {
        ...this.meta,
        saltB64: toB64(salt),
        iterations: PBKDF2_ITERATIONS,
        wrappedSecretIvB64: toB64(wrapIv),
        wrappedSecretCtB64: toB64(wrappedCt),
        verifyIvB64: toB64(verifyIv),
        verifyCtB64: toB64(verifyCt),
        updatedAt: Date.now(),
      };
      this.meta = updated;
      return updated;
    } finally {
      secret.fill(0);
    }
  }

  async hashPath(logicalPath: string): Promise<string> {
    if (!this.keySalt) {
      throw new Error("Vault is locked");
    }
    const subtle = getSubtle();
    const pathBytes = new TextEncoder().encode(logicalPath);
    const input = new Uint8Array(this.keySalt.byteLength + pathBytes.byteLength);
    input.set(this.keySalt, 0);
    input.set(pathBytes, this.keySalt.byteLength);
    const digest = new Uint8Array(await subtle.digest("SHA-256", input as BufferSource));
    return VAULT_KEY_PREFIX + toHex(digest);
  }

  async encryptEntry(entry: PlaintextEntryPayload): Promise<EncryptedEntryRecord> {
    if (!this.dek || !this.keySalt) {
      throw new Error("Vault is locked");
    }
    const subtle = getSubtle();
    const hashedPath = await this.hashPath(entry.path);
    const headerObj = {
      p: entry.path,
      k: entry.kind,
      m: entry.mtimeMs,
      b: entry.birthtimeMs,
    };
    const headerBytes = new TextEncoder().encode(JSON.stringify(headerObj));
    const bodyBytes = entry.bytes || new Uint8Array(0);
    const frame = new Uint8Array(4 + headerBytes.byteLength + bodyBytes.byteLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, headerBytes.byteLength, false);
    frame.set(headerBytes, 4);
    if (bodyBytes.byteLength > 0) {
      frame.set(bodyBytes, 4 + headerBytes.byteLength);
    }
    const iv = randomBytes(12);
    const ct = new Uint8Array(
      await subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, this.dek, frame as BufferSource),
    );
    return {
      path: hashedPath,
      kind: "enc",
      iv,
      ct,
    };
  }

  async decryptEntry(record: EncryptedEntryRecord): Promise<PlaintextEntryPayload> {
    if (!this.dek) {
      throw new Error("Vault is locked");
    }
    const subtle = getSubtle();
    const iv = record.iv instanceof Uint8Array ? record.iv : new Uint8Array(record.iv);
    const ct = record.ct instanceof Uint8Array ? record.ct : new Uint8Array(record.ct);
    const frame = new Uint8Array(
      await subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, this.dek, ct as BufferSource),
    );
    if (frame.byteLength < 4) {
      throw new Error("Corrupted encrypted VFS entry");
    }
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const headerLen = view.getUint32(0, false);
    if (4 + headerLen > frame.byteLength) {
      throw new Error("Corrupted encrypted VFS header");
    }
    const headerStr = new TextDecoder().decode(frame.subarray(4, 4 + headerLen));
    const header = JSON.parse(headerStr) as { p: string; k: "file" | "dir" | "tombstone"; m: number; b: number };
    const body = frame.subarray(4 + headerLen);
    return {
      path: header.p,
      kind: header.k,
      bytes: header.k === "file" ? new Uint8Array(body) : undefined,
      mtimeMs: header.m,
      birthtimeMs: header.b,
    };
  }
}
