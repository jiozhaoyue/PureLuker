import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './targets.mjs';

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(relPath) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) throw new Error(`Missing icon: ${relPath}`);
  const buf = fs.readFileSync(abs);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error(`${relPath}: invalid PNG signature`);
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`${relPath}: expected 8-bit RGB/RGBA PNG, got depth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const recon = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const f = raw[src + x];
      const a = x >= bpp ? recon[dst + x - bpp] : 0;
      const b = y > 0 ? recon[prev + x] : 0;
      const c = x >= bpp && y > 0 ? recon[prev + x - bpp] : 0;
      let v = f;
      if (filter === 1) v = (f + a) & 0xff;
      else if (filter === 2) v = (f + b) & 0xff;
      else if (filter === 3) v = (f + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (f + paeth(a, b, c)) & 0xff;
      recon[dst + x] = v;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, s = 0, d = 0; i < width * height; i++, s += bpp, d += 4) {
    rgba[d] = recon[s];
    rgba[d + 1] = recon[s + 1];
    rgba[d + 2] = recon[s + 2];
    rgba[d + 3] = bpp === 4 ? recon[s + 3] : 255;
  }
  return { width, height, hasAlpha: colorType === 6, rgba };
}

const px = (im, x, y) => {
  const i = (y * im.width + x) * 4;
  return { r: im.rgba[i], g: im.rgba[i + 1], b: im.rgba[i + 2], a: im.rgba[i + 3] };
};

const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); };

try {
  // 1. Canonical rounded desktop & extension exact sizes
  for (const [rel, size] of [
    ['assets/icons/desktop-icon.png', 512],
    ['assets/icons/icon-256.png', 256],
    ['assets/icons/icon-128.png', 128],
    ['assets/icons/icon-48.png', 48],
    ['src-tauri/icons/32x32.png', 32],
    ['src-tauri/icons/128x128.png', 128],
    ['src-tauri/icons/128x128@2x.png', 256],
    ['apps/vscode-extension/icon.png', 128],
  ]) {
    const im = decodePng(rel);
    check(im.width === size && im.height === size, `${rel}: expected ${size}x${size}, got ${im.width}x${im.height}`);
    check(im.hasAlpha && px(im, 0, 0).a === 0, `${rel}: expected transparent outer corner`);
  }

  // 2. PWA maskable icons (opaque dark plate, white ring strictly inside W3C 80% safe circle)
  for (const [rel, size] of [
    ['assets/icons/maskable-192x192.png', 192],
    ['assets/icons/maskable-512x512.png', 512],
  ]) {
    const im = decodePng(rel);
    check(im.width === size && im.height === size, `${rel}: expected ${size}x${size}, got ${im.width}x${im.height}`);
    check(!im.hasAlpha, `${rel}: maskable icon must be opaque RGB`);
    const safeR = size * 0.4;
    const c = (size - 1) / 2;
    let brightOutside = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if ((x - c) ** 2 + (y - c) ** 2 > safeR * safeR) {
          const p = px(im, x, y);
          if (p.r > 120 && p.g > 120 && p.b > 120) brightOutside++;
        }
      }
    }
    check(brightOutside === 0, `${rel}: ${brightOutside} bright ring pixel(s) outside 80% W3C maskable safe circle`);
  }

  // 3. Android 432x432 Adaptive Icon layers (66dp safe circle = radius 132px)
  for (const rel of ['assets/icons/android-foreground-432.png', 'assets/icons/android-monochrome-432.png']) {
    const im = decodePng(rel);
    check(im.width === 432 && im.height === 432, `${rel}: expected 432x432, got ${im.width}x${im.height}`);
    let outside = 0;
    for (let y = 0; y < 432; y++) {
      for (let x = 0; x < 432; x++) {
        const dx = x - 215.5;
        const dy = y - 215.5;
        if (dx * dx + dy * dy > 132 * 132 && px(im, x, y).a > 10) outside++;
      }
    }
    check(outside === 0, `${rel}: ${outside} pixel(s) outside Android 66dp safe zone`);
    check(px(im, 216, 216).a === 0, `${rel}: interior silhouette must remain transparent`);
  }

  // 4. iOS 1024x1024 Light / Dark cutout / Tinted
  const iosLight = decodePng('assets/icons/ios-light-1024.png');
  const iosDark = decodePng('assets/icons/ios-dark-1024.png');
  const iosTinted = decodePng('assets/icons/ios-tinted-1024.png');
  check(iosLight.width === 1024 && !iosLight.hasAlpha && px(iosLight, 0, 0).r >= 245, 'ios-light-1024.png invalid');
  check(iosDark.width === 1024 && iosDark.hasAlpha && px(iosDark, 0, 0).a === 0 && px(iosDark, 512, 512).a === 0, 'ios-dark-1024.png must be transparent cutout');
  check(iosTinted.width === 1024 && !iosTinted.hasAlpha && px(iosTinted, 0, 0).r <= 10, 'ios-tinted-1024.png invalid');

  // 5. HarmonyOS media & module.json5 wiring
  const hApp = decodePng('apps/harmony/entry/src/main/resources/base/media/app_icon.png');
  const hSplash = decodePng('apps/harmony/entry/src/main/resources/base/media/start_window_icon.png');
  check(hApp.width === 512 && !hApp.hasAlpha, 'harmony app_icon.png invalid');
  check(hSplash.width === 512 && hSplash.hasAlpha && px(hSplash, 0, 0).a === 0, 'harmony start_window_icon.png invalid');
  const hMod = fs.readFileSync(path.join(ROOT, 'apps/harmony/entry/src/main/module.json5'), 'utf8');
  check(hMod.includes('$media:app_icon') && hMod.includes('$media:start_window_icon'), 'HarmonyOS module.json5 missing icon / startWindowIcon wiring');

  // 6. VS Code extension manifest icon field
  const vsPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/vscode-extension/package.json'), 'utf8'));
  check(vsPkg.icon === 'icon.png', `apps/vscode-extension/package.json icon must be "icon.png", got ${vsPkg.icon}`);

  // 7. Built PWA manifest separates `any` and `maskable`
  const builtManifestPath = path.join(ROOT, 'dist/web/manifest.json');
  if (fs.existsSync(builtManifestPath)) {
    const mf = JSON.parse(fs.readFileSync(builtManifestPath, 'utf8'));
    const hasSeparateMaskable = Array.isArray(mf.icons) && mf.icons.some((i) => i.purpose === 'maskable' && String(i.src).includes('maskable-'));
    const hasMixed = Array.isArray(mf.icons) && mf.icons.some((i) => i.purpose === 'any maskable');
    check(hasSeparateMaskable && !hasMixed, 'dist/web/manifest.json must separate `any` and `maskable` icons');
  }
} catch (err) {
  failures.push(err instanceof Error ? err.message : String(err));
}

if (failures.length > 0) {
  console.error('[check-icons] FAILED:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('[check-icons] PASSED: all Web/PWA (any+maskable), Desktop, Android Adaptive, iOS (L/D/T), HarmonyOS, VS Code & Browser Ext icons verified.');
