import { describe, it, expect } from "vitest";
import { PureLukerVfs } from "../src/runtime/vfs/index.js";
import {
  readMultiUserConfig,
  writeMultiUserConfig,
  applySafeModeIfRequested,
  restoreSafeModeBackup,
  hasSafeModeBackup,
} from "../src/runtime/targets/runtime-config-helpers.js";

describe("Multi-user YAML config & Safe Mode settings snapshot", () => {
  it("reads and updates enableUserAccounts and enableDiscreetLogin in /app/config.yaml", () => {
    const vfs = new PureLukerVfs();
    vfs.writeFileSync("/app/config.yaml", "port: 8000\nenableUserAccounts: false\n");
    expect(readMultiUserConfig(vfs)).toEqual({
      enableUserAccounts: false,
      enableDiscreetLogin: false,
    });

    const updated = writeMultiUserConfig(vfs, { enableUserAccounts: true, enableDiscreetLogin: true });
    expect(updated).toEqual({ enableUserAccounts: true, enableDiscreetLogin: true });
    const raw = vfs.readFileSync("/app/config.yaml", "utf8") as string;
    expect(raw).toContain("enableUserAccounts: true");
    expect(raw).toContain("enableDiscreetLogin: true");
    expect(raw).toContain("port: 8000");
  });

  it("snapshots settings, disables third-party extensions and resets custom_css in Safe Mode, then restores losslessly", () => {
    const vfs = new PureLukerVfs();
    vfs.mkdirSync("/app/data/default-user", { recursive: true });
    vfs.mkdirSync("/app/public/scripts/extensions/third-party/broken-ext", { recursive: true });
    const originalSettings = JSON.stringify({
      custom_css: "body { display: none; }",
      extension_settings: { disabledExtensions: [] },
      chat_settings: { keepMe: true },
    });
    vfs.writeFileSync("/app/data/default-user/settings.json", originalSettings);

    (globalThis as any).__PURELUKER_SAFE_MODE__ = true;
    try {
      expect(applySafeModeIfRequested(vfs)).toBe(true);
      expect(hasSafeModeBackup(vfs)).toBe(true);
      const sanitized = JSON.parse(vfs.readFileSync("/app/data/default-user/settings.json", "utf8") as string);
      expect(sanitized.custom_css).toBe("");
      expect(sanitized.extension_settings.disabledExtensions).toContain("third-party/broken-ext");
      expect(sanitized.chat_settings.keepMe).toBe(true);

      expect(restoreSafeModeBackup(vfs)).toBe(true);
      expect(hasSafeModeBackup(vfs)).toBe(false);
      expect(vfs.readFileSync("/app/data/default-user/settings.json", "utf8")).toBe(originalSettings);
    } finally {
      delete (globalThis as any).__PURELUKER_SAFE_MODE__;
    }
  });
});
