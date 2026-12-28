import type { PureLukerVfs } from "../vfs/index.js";

export interface MultiUserConfig {
  enableUserAccounts: boolean;
  enableDiscreetLogin: boolean;
}

export function readYamlBool(vfs: PureLukerVfs, configPath: string, key: string, fallback = false): boolean {
  try {
    if (!vfs.existsSync(configPath)) return fallback;
    const raw = vfs.readFileSync(configPath, "utf8") as string;
    const re = new RegExp("^\\s*" + key + "\\s*:\\s*(true|false)\\b", "im");
    const m = raw.match(re);
    if (!m) return fallback;
    return m[1].toLowerCase() === "true";
  } catch {
    return fallback;
  }
}

export function readMultiUserConfig(vfs: PureLukerVfs, configPath = "/app/config.yaml"): MultiUserConfig {
  return {
    enableUserAccounts: readYamlBool(vfs, configPath, "enableUserAccounts", false),
    enableDiscreetLogin: readYamlBool(vfs, configPath, "enableDiscreetLogin", false),
  };
}

export function writeMultiUserConfig(
  vfs: PureLukerVfs,
  update: Partial<MultiUserConfig>,
  configPath = "/app/config.yaml",
): MultiUserConfig {
  let raw = "";
  try {
    if (vfs.existsSync(configPath)) {
      raw = vfs.readFileSync(configPath, "utf8") as string;
    }
  } catch {
    raw = "";
  }

  const upsert = (content: string, key: string, val: boolean): string => {
    const re = new RegExp("^(\\s*" + key + "\\s*:\\s*)(?:true|false)([^\\r\\n]*)", "im");
    if (re.test(content)) {
      return content.replace(re, "$1" + (val ? "true" : "false") + "$2");
    }
    const sep = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    return content + sep + key + ": " + (val ? "true" : "false") + "\n";
  };

  if (typeof update.enableUserAccounts === "boolean") {
    raw = upsert(raw, "enableUserAccounts", update.enableUserAccounts);
  }
  if (typeof update.enableDiscreetLogin === "boolean") {
    raw = upsert(raw, "enableDiscreetLogin", update.enableDiscreetLogin);
  }
  vfs.writeFileSync(configPath, raw);
  return readMultiUserConfig(vfs, configPath);
}

const SAFE_MODE_BACKUP_PATH = "/app/data/default-user/settings.safe-mode-backup.json";

export function applySafeModeIfRequested(vfs: PureLukerVfs, defaultSettingsPath = "/app/data/default-user/settings.json"): boolean {
  const active = Boolean((globalThis as Record<string, unknown>).__PURELUKER_SAFE_MODE__);
  if (!active) return false;
  if (!vfs.existsSync(defaultSettingsPath)) return true;
  try {
    const raw = vfs.readFileSync(defaultSettingsPath, "utf8") as string;
    if (!vfs.existsSync(SAFE_MODE_BACKUP_PATH)) {
      vfs.writeFileSync(SAFE_MODE_BACKUP_PATH, raw);
    }
    const parsed = JSON.parse(raw) as Record<string, any>;
    parsed.custom_css = "";
    const extSettings = (parsed.extension_settings && typeof parsed.extension_settings === "object")
      ? parsed.extension_settings
      : {};
    const disabled = new Set<string>(Array.isArray(extSettings.disabledExtensions) ? extSettings.disabledExtensions : []);
    const extDirs = ["/app/public/scripts/extensions/third-party", "/app/data/default-user/extensions"];
    for (const dir of extDirs) {
      if (vfs.existsSync(dir)) {
        for (const entry of vfs.readdirSync(dir) as string[]) {
          if (entry && !entry.startsWith(".")) {
            disabled.add("third-party/" + entry);
            disabled.add(entry);
          }
        }
      }
    }
    extSettings.disabledExtensions = Array.from(disabled);
    parsed.extension_settings = extSettings;
    vfs.writeFileSync(defaultSettingsPath, JSON.stringify(parsed, null, 4));
  } catch (err) {
    console.warn("[PureLuker] Safe Mode settings sanitization failed:", err);
  }
  return true;
}

export function restoreSafeModeBackup(vfs: PureLukerVfs, defaultSettingsPath = "/app/data/default-user/settings.json"): boolean {
  if (!vfs.existsSync(SAFE_MODE_BACKUP_PATH)) return false;
  const backup = vfs.readFileSync(SAFE_MODE_BACKUP_PATH, "utf8") as string;
  vfs.writeFileSync(defaultSettingsPath, backup);
  try {
    vfs.unlinkSync(SAFE_MODE_BACKUP_PATH);
  } catch {}
  return true;
}

export function hasSafeModeBackup(vfs: PureLukerVfs): boolean {
  return vfs.existsSync(SAFE_MODE_BACKUP_PATH);
}
