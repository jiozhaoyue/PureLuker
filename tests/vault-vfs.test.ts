import { describe, it, expect } from "vitest";
import { PureLukerVfs } from "../src/runtime/vfs/index.js";
import { VAULT_META_KEY, VAULT_KEY_PREFIX } from "../src/runtime/vfs/vault.js";

function createFakeIdb() {
  const store = new Map<string, any>();
  const fakeDb: any = {
    async getAll() {
      return Array.from(store.values());
    },
    transaction() {
      return {
        objectStore() {
          return {
            async put(val: any) {
              store.set(val.path, val);
            },
            async delete(key: string) {
              store.delete(key);
            },
            async clear() {
              store.clear();
            },
          };
        },
        done: Promise.resolve(),
      };
    },
  };
  return { store, openDbFn: (async () => fakeDb) as any };
}

describe("PureLukerVfs WebCrypto AES-GCM Vault (Envelope DEK+KEK)", () => {
  it("encrypts file contents and hashes all IndexedDB keys so DevTools sees zero paths or plaintext", async () => {
    const { store, openDbFn } = createFakeIdb();
    const vfs = new PureLukerVfs();
    await vfs.hydrate("test-vault-1", openDbFn);

    vfs.mkdirSync("/app/data/default-user/chats", { recursive: true });
    vfs.writeFileSync("/app/data/default-user/chats/secret-roleplay.jsonl", "SUPER_SECRET_CHAT_LINE_12345");
    await vfs.flush();

    expect(store.has("/app/data/default-user/chats/secret-roleplay.jsonl")).toBe(true);
    expect(vfs.getVaultStatus()).toBe("disabled");

    // Enable Vault
    await vfs.enableVault("my-strong-pass-2026");
    expect(vfs.getVaultStatus()).toBe("unlocked");
    expect(store.has(VAULT_META_KEY)).toBe(true);
    expect(store.has("/app/data/default-user/chats/secret-roleplay.jsonl")).toBe(false);

    // Every non-meta key must be hashed with enc: prefix and contain zero plaintext
    const allRecords = Array.from(store.values());
    const encRecords = allRecords.filter((r) => r.kind === "enc");
    expect(encRecords.length).toBeGreaterThanOrEqual(2);
    for (const r of encRecords) {
      expect(r.path.startsWith(VAULT_KEY_PREFIX)).toBe(true);
      expect(r.path).not.toContain("secret-roleplay");
      const rawText = Buffer.from(r.ct).toString("utf8");
      expect(rawText).not.toContain("SUPER_SECRET_CHAT_LINE_12345");
      expect(rawText).not.toContain("secret-roleplay");
    }

    // Subsequent writes while unlocked also persist encrypted
    vfs.writeFileSync("/app/data/default-user/secrets.json", JSON.stringify({ api_key: "sk-live-secret-999" }));
    await vfs.flush();
    for (const r of store.values()) {
      if (r.kind === "enc") {
        expect(Buffer.from(r.ct).toString("utf8")).not.toContain("sk-live-secret-999");
      }
    }

    // Lock clears memory
    await vfs.lockVault();
    expect(vfs.getVaultStatus()).toBe("locked");
    expect(vfs.existsSync("/app/data/default-user/chats/secret-roleplay.jsonl")).toBe(false);

    // Re-hydrate in a fresh VFS instance: starts locked, rejects wrong password, restores losslessly with right password
    const vfs2 = new PureLukerVfs();
    await vfs2.hydrate("test-vault-1", openDbFn);
    expect(vfs2.getVaultStatus()).toBe("locked");
    expect(vfs2.existsSync("/app/data/default-user/chats/secret-roleplay.jsonl")).toBe(false);

    await expect(vfs2.unlockVault("wrong-pass")).rejects.toThrow(/Invalid vault passphrase/i);
    expect(vfs2.getVaultStatus()).toBe("locked");

    await vfs2.unlockVault("my-strong-pass-2026");
    expect(vfs2.getVaultStatus()).toBe("unlocked");
    expect(vfs2.readFileSync("/app/data/default-user/chats/secret-roleplay.jsonl", "utf8")).toBe("SUPER_SECRET_CHAT_LINE_12345");
    expect(vfs2.readFileSync("/app/data/default-user/secrets.json", "utf8")).toContain("sk-live-secret-999");

    // Change passphrase (instant DEK re-wrap without re-encrypting entries)
    const beforeEncCount = Array.from(store.values()).filter((r) => r.kind === "enc").length;
    await expect(vfs2.changeVaultPassphrase("bad-old", "new-pass-999")).rejects.toThrow(/Invalid vault passphrase/i);
    await vfs2.changeVaultPassphrase("my-strong-pass-2026", "new-pass-999");
    expect(Array.from(store.values()).filter((r) => r.kind === "enc").length).toBe(beforeEncCount);

    // Verify new passphrase unlocks fresh instance and old passphrase fails
    const vfs3 = new PureLukerVfs();
    await vfs3.hydrate("test-vault-1", openDbFn);
    await expect(vfs3.unlockVault("my-strong-pass-2026")).rejects.toThrow(/Invalid vault passphrase/i);
    await vfs3.unlockVault("new-pass-999");
    expect(vfs3.readFileSync("/app/data/default-user/chats/secret-roleplay.jsonl", "utf8")).toBe("SUPER_SECRET_CHAT_LINE_12345");

    // Disable vault re-materializes plaintext cleanly
    await expect(vfs3.disableVault("wrong")).rejects.toThrow(/Invalid vault passphrase/i);
    await vfs3.disableVault("new-pass-999");
    expect(vfs3.getVaultStatus()).toBe("disabled");
    expect(store.has(VAULT_META_KEY)).toBe(false);
    expect(store.has("/app/data/default-user/chats/secret-roleplay.jsonl")).toBe(true);
  });
});
