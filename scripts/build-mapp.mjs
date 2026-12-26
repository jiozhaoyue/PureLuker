#!/usr/bin/env node
/**
 * Pure-glue Discourse Mini App (mapp) packager for PureLuker & PureTavern.
 * Zero coupling to upstream Luker / SillyTavern source files.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { loadTarget, resolveTargetId, ROOT } from "./targets.mjs";

const LIMITS = {
  archiveBytes: 32 * 1024 * 1024,
  expandedBytes: 128 * 1024 * 1024,
  singleFileBytes: 32 * 1024 * 1024,
  fileCount: 1024,
};

const DEFAULT_GATEWAY_URL = "https://pureluker-mapp-gateway.jiozhaoyue.workers.dev/v1/proxy";
const DEFAULT_MAPP_IDS = {
  luker: "019a2a58-0000-7000-8000-000000000001",
  sillytavern: "019a2a58-0000-7000-8000-000000000002",
};

function getArg(name) {
  const prefix = "--" + name + "=";
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : "";
}

function toMappSemver(version) {
  const m = String(version || "0.1.0").trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return "0.1.0";
  return Number(m[1]) + "." + Number(m[2]) + "." + Number(m[3]);
}

function isUuidV7(id) {
  return typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > LIMITS.fileCount) {
    throw new Error("Invalid mapp file count: " + String(entries && entries.length));
  }
  const seen = new Set();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let expanded = 0;

  for (const [rawName, rawData] of entries) {
    const name = String(rawName).normalize("NFC");
    if (!name || name.includes("..") || name.includes("\\") || name.includes(":") || seen.has(name)) {
      throw new Error("Unsafe or duplicate package path: " + rawName);
    }
    seen.add(name);
    const data = Buffer.from(rawData);
    expanded += data.length;
    if (data.length > LIMITS.singleFileBytes) {
      throw new Error("Single file exceeds 32 MiB limit: " + name + " (" + data.length + " bytes)");
    }
    if (expanded > LIMITS.expandedBytes) {
      throw new Error("Expanded package exceeds 128 MiB limit (" + expanded + " bytes)");
    }
    const nameBuf = Buffer.from(name, "utf8");
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.copy(central, 8, 6, 28);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, comp);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  const zipBuf = Buffer.concat([...localParts, centralDir, eocd]);
  if (zipBuf.length + 96 > LIMITS.archiveBytes) {
    throw new Error("app.zip exceeds 32 MiB limit (" + zipBuf.length + " bytes)");
  }
  return zipBuf;
}

function validateMarkupAndBundle(indexHtml, appJs, appCss) {
  if (/<\s*(?:script|link|iframe|frame|frameset|object|embed|applet|portal|fencedframe)\b/i.test(indexHtml)) {
    throw new Error("apps/mapp/index.html contains forbidden tag");
  }
  if (/<\/script/i.test(appJs)) throw new Error("apps/mapp/app.js contains forbidden </script literal");
  if (/<\/style/i.test(appCss)) throw new Error("apps/mapp/app.css contains forbidden </style literal");
}

function findSinglefileHtml(targetId, brand, pkgVersion) {
  const exact = path.join(ROOT, "dist", brand + "-" + pkgVersion + "-singlefile-lite.html");
  if (fs.existsSync(exact)) return exact;
  const distDir = path.join(ROOT, "dist");
  if (fs.existsSync(distDir)) {
    const pattern = new RegExp("^" + brand + "-.*-singlefile-lite\\.html$");
    const matches = fs.readdirSync(distDir).filter((f) => pattern.test(f)).sort().reverse();
    if (matches.length > 0) return path.join(distDir, matches[0]);
  }
  throw new Error("Single-file Lite HTML not found for " + targetId + ". Run: node scripts/build-singlefile.mjs --target=" + targetId);
}

async function main() {
  const targetId = resolveTargetId();
  const target = loadTarget(targetId);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const brand = targetId === "luker" ? "PureLuker" : target.brandName || "PureTavern";
  const version = getArg("version") || toMappSemver(pkg.version);
  const mappId = getArg("mapp-id") || process.env.MINI_APP_ID || DEFAULT_MAPP_IDS[targetId] || DEFAULT_MAPP_IDS.luker;
  const gatewayUrl = getArg("gateway-url") || process.env.MAPP_GATEWAY_URL || DEFAULT_GATEWAY_URL;
  const authMode = getArg("auth-mode") || process.env.MAPP_AUTH_MODE || "auto";

  if (!isUuidV7(mappId)) throw new Error("Invalid MINI_APP_ID (must be UUIDv7): " + mappId);
  if (!/^https:\/\//i.test(gatewayUrl)) throw new Error("Invalid gateway URL (must be https://): " + gatewayUrl);

  const singlefilePath = findSinglefileHtml(targetId, brand, pkg.version);
  const rawHtml = fs.readFileSync(singlefilePath);
  const payloadGz = zlib.gzipSync(rawHtml, { level: 9 });

  const glueDir = path.join(ROOT, "apps", "mapp");
  const indexHtml = fs.readFileSync(path.join(glueDir, "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(glueDir, "app.js"), "utf8");
  const appCss = fs.readFileSync(path.join(glueDir, "app.css"), "utf8");
  validateMarkupAndBundle(indexHtml, appJs, appCss);

  const manifest = {
    format: 1,
    id: mappId,
    version,
    entry: "index.html",
    script: "app.js",
    style: "app.css",
    permissions: ["user.read", "theme.read", "storage.read", "storage.write", "network.request", "files.save"],
    tags: targetId === "luker" ? ["ai", "roleplay", "pureluker"] : ["ai", "roleplay", "puretavern"],
    assets: ["assets/payload.bin"],
    endpoints: {
      proxy: {
        url: gatewayUrl,
        method: "POST",
        auth: authMode,
      },
    },
  };

  const strings = {
    appName: brand + " (Mapp)",
    brand,
    target: targetId,
    version: pkg.version,
    mappVersion: version,
    gateway: gatewayUrl,
  };

  const files = [
    ["manifest.json", JSON.stringify(manifest, null, 2)],
    ["index.html", indexHtml],
    ["app.js", appJs],
    ["app.css", appCss],
    ["strings.json", JSON.stringify(strings, null, 2)],
    ["assets/payload.bin", payloadGz],
  ].sort(([a], [b]) => a.localeCompare(b));

  const zipBuf = buildZip(files);
  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");

  const outDir = path.join(ROOT, "dist", "mapp-" + targetId);
  fs.mkdirSync(outDir, { recursive: true });
  const appZipPath = path.join(outDir, "app.zip");
  const releaseZipPath = path.join(ROOT, "dist", brand + "-" + pkg.version + "-mapp-app.zip");
  fs.writeFileSync(appZipPath, zipBuf);
  fs.writeFileSync(releaseZipPath, zipBuf);
  fs.writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify({ manifest, zip_sha256: sha256, zip_size: zipBuf.length, source_singlefile: path.basename(singlefilePath) }, null, 2)
  );

  console.log(
    "[build-mapp:" + targetId + "] Built " + path.basename(releaseZipPath) +
      " (" + (zipBuf.length / (1024 * 1024)).toFixed(2) + " MiB, sha256=" + sha256.slice(0, 12) +
      "..., payload=" + (payloadGz.length / (1024 * 1024)).toFixed(2) + " MiB gz)"
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
