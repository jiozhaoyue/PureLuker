#!/usr/bin/env python3
"""Generate PureLuker's cross-platform adaptive monochrome cutout icons.

Visual contract (PT subject + Luker style — zero foreign tavern icons):
  - Subject: PureTavern/PT resting long-hair girl silhouette (canonical 1024x1024
    alpha-cutout master `assets/icons/pureluker-logo-mask.png`, extracted from
    commit `a80d851:assets/icons/icon-master.png`).
  - Style: Exact Luker monochrome transparent-cutout ring pattern — only the
    outer circle ring is pigmented; the interior silhouette remains transparent
    so the host surface (or platform icon plate) shows through. No colored
    badges, no dashed rings, no drop shadows, no Luker maid character, no ST brain.

Covers every dimension across Web/PWA (split `any` & `maskable`), PureTavern
(`/st/`), Desktop (Tauri + multi-res `.ico`/`.icns` + Tray), Android Adaptive
Icons (432x432 66dp safe-zone foreground + Android 13+ monochrome), iOS AppIcon
(1024x1024 Light / Dark cutout / Tinted), HarmonyOS NEXT, VS Code Extension,
and Chromium/Firefox MV3 Browser Extensions (16/32/48/128).
"""

from __future__ import annotations

import argparse
import io
import re
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "assets" / "icons"
MASK_PATH = ICONS_DIR / "pureluker-logo-mask.png"

ICO_SIZES = (16, 32, 48, 64, 128, 256)
FAVICON_PNG_SIZE = 32
APPLE_ICON_SIZES = (57, 72, 114, 144, 192, 512)
EXT_ICON_SIZES = (16, 32, 48, 128, 256)

DARK_TOP_RGB = (28, 31, 38)
DARK_BOT_RGB = (17, 19, 24)
PLATE_BG_HEX = "#15171A"


def make_circle_mask(size: int, supersample: int = 4) -> np.ndarray:
    hi = size * supersample
    yy, xx = np.ogrid[:hi, :hi]
    center = (hi - 1) / 2.0
    radius = hi / 2.0 - 0.5 * supersample
    dist2 = (xx - center) ** 2 + (yy - center) ** 2
    hi_mask = (dist2 <= radius * radius).astype(np.float32)
    return hi_mask.reshape(size, supersample, size, supersample).mean(axis=(1, 3))


def make_rounded_rect_mask(
    size: int,
    inset_frac: float = 0.04,
    radius_frac: float = 0.225,
    supersample: int = 4,
) -> np.ndarray:
    hi = size * supersample
    inset = hi * inset_frac
    half_extent = hi / 2.0 - inset
    radius = (2.0 * half_extent) * radius_frac
    inner_half = half_extent - radius
    coords = np.arange(hi, dtype=np.float32) - (hi - 1) / 2.0
    dx = np.maximum(np.abs(coords[None, :]) - inner_half, 0.0)
    dy = np.maximum(np.abs(coords[:, None]) - inner_half, 0.0)
    hi_mask = (dx * dx + dy * dy <= radius * radius).astype(np.float32)
    return hi_mask.reshape(size, supersample, size, supersample).mean(axis=(1, 3))


def load_ring_mask(mask_path: Path) -> np.ndarray:
    im = Image.open(mask_path).convert("RGBA")
    if im.size != (1024, 1024):
        raise ValueError(f"Expected 1024x1024 master mask, got {im.size}")
    alpha = np.asarray(im, dtype=np.float32)[:, :, 3] / 255.0
    return np.clip(alpha, 0.0, 1.0) * make_circle_mask(1024, supersample=4)


def render_cutout(ring_b: np.ndarray, rgb: tuple[int, int, int]) -> Image.Image:
    size = ring_b.shape[0]
    out = np.zeros((size, size, 4), dtype=np.uint8)
    out[:, :, 0] = rgb[0]
    out[:, :, 1] = rgb[1]
    out[:, :, 2] = rgb[2]
    out[:, :, 3] = np.clip(np.rint(ring_b * 255.0), 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def render_tile(
    emblem: Image.Image,
    size: int,
    emblem_scale: float,
    top_rgb: tuple[int, int, int],
    bot_rgb: tuple[int, int, int],
) -> Image.Image:
    t = np.linspace(0.0, 1.0, size, dtype=np.float32)[:, None, None]
    top = np.array(top_rgb, dtype=np.float32)[None, None, :]
    bot = np.array(bot_rgb, dtype=np.float32)[None, None, :]
    grad = np.broadcast_to(top * (1.0 - t) + bot * t, (size, size, 3))
    base = Image.fromarray(np.clip(np.rint(grad), 0, 255).astype(np.uint8), mode="RGB").convert("RGBA")
    px = round(size * emblem_scale)
    resized = emblem.resize((px, px), Image.Resampling.LANCZOS)
    off = (size - px) // 2
    base.alpha_composite(resized, (off, off))
    return base.convert("RGB")


def render_rounded_tile(
    emblem: Image.Image,
    size: int,
    emblem_scale: float,
    top_rgb: tuple[int, int, int],
    bot_rgb: tuple[int, int, int],
    inset_frac: float = 0.04,
    radius_frac: float = 0.225,
    rim_alpha: float = 0.10,
) -> Image.Image:
    t = np.linspace(0.0, 1.0, size, dtype=np.float32)[:, None, None]
    top = np.array(top_rgb, dtype=np.float32)[None, None, :]
    bot = np.array(bot_rgb, dtype=np.float32)[None, None, :]
    grad = np.broadcast_to(top * (1.0 - t) + bot * t, (size, size, 3)).copy()

    outer = make_rounded_rect_mask(size, inset_frac=inset_frac, radius_frac=radius_frac)
    if rim_alpha > 0.0:
        inner = make_rounded_rect_mask(size, inset_frac=inset_frac + max(1.0, 1.5) / size, radius_frac=radius_frac)
        rim = np.clip(outer - inner, 0.0, 1.0)[:, :, None] * rim_alpha
        grad = grad * (1.0 - rim) + 255.0 * rim

    plate = np.zeros((size, size, 4), dtype=np.uint8)
    plate[:, :, :3] = np.clip(np.rint(grad), 0, 255).astype(np.uint8)
    plate[:, :, 3] = np.clip(np.rint(outer * 255.0), 0, 255).astype(np.uint8)
    base = Image.fromarray(plate, mode="RGBA")
    px = round(size * emblem_scale)
    resized = emblem.resize((px, px), Image.Resampling.LANCZOS)
    off = (size - px) // 2
    base.alpha_composite(resized, (off, off))
    return base


def render_padded_rgba(emblem: Image.Image, size: int, emblem_scale: float) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = round(size * emblem_scale)
    resized = emblem.resize((px, px), Image.Resampling.LANCZOS)
    off = (size - px) // 2
    canvas.alpha_composite(resized, (off, off))
    return canvas


def render_monochrome_mask(ring_b: np.ndarray, size: int, emblem_scale: float) -> Image.Image:
    mono = np.zeros((1024, 1024, 4), dtype=np.uint8)
    mono[:, :, 3] = np.clip(np.rint(ring_b * 255.0), 0, 255).astype(np.uint8)
    return render_padded_rgba(Image.fromarray(mono, mode="RGBA"), size, emblem_scale)


def trace_ring_svg_potrace(ring_b: np.ndarray) -> tuple[str, str]:
    """Trace the 1024x1024 cutout mask with `potrace` into a single smooth SVG path + transform."""
    # Potrace traces dark pixels (0) as foreground and white (255) as background.
    # Here the outer ring (ring_b >= 0.5) must be foreground.
    bw = np.where(ring_b >= 0.5, 0, 255).astype(np.uint8)
    with tempfile.TemporaryDirectory(prefix="pl-trace-") as td:
        pbm = Path(td) / "mask.pgm"
        svg_out = Path(td) / "out.svg"
        Image.fromarray(bw, mode="L").save(pbm)
        subprocess.run(
            [
                "potrace",
                str(pbm),
                "-s",
                "--flat",
                "--turdsize",
                "16",
                "--alphamax",
                "1.0",
                "--opttolerance",
                "0.45",
                "-o",
                str(svg_out),
            ],
            check=True,
        )
        raw = svg_out.read_text(encoding="utf-8")
    g_match = re.search(r'<g\s+transform="([^"]+)"', raw)
    p_matches = re.findall(r'<path\s+d="([^"]+)"', raw)
    if not p_matches:
        raise RuntimeError("potrace emitted no SVG paths")
    # Combine any subpaths into a single evenodd path matching Luker's single-<path> contract
    combined_d = re.sub(r"\s+", " ", " ".join(p_matches)).strip()
    transform = g_match.group(1) if g_match else ""
    return transform, combined_d


def build_cutout_svg(
    transform: str,
    path_d: str,
    *,
    light_fill: str = "#000000",
    dark_fill: str | None = None,
) -> str:
    tf_attr = f' transform="{transform}"' if transform else ""
    if dark_fill is None:
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">\n'
            '  <defs><clipPath id="c"><circle cx="512" cy="512" r="511.5"/></clipPath></defs>\n'
            '  <g clip-path="url(#c)">\n'
            f'    <g{tf_attr}><path fill="{light_fill}" fill-rule="evenodd" d="{path_d}"/></g>\n'
            "  </g>\n"
            "</svg>\n"
        )
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">\n'
        "  <style>\n"
        f"    .ring {{ fill: {light_fill}; }}\n"
        "    @media (prefers-color-scheme: dark) {\n"
        f"      .ring {{ fill: {dark_fill}; }}\n"
        "    }\n"
        "  </style>\n"
        '  <defs><clipPath id="c"><circle cx="512" cy="512" r="511.5"/></clipPath></defs>\n'
        '  <g clip-path="url(#c)">\n'
        f'    <g{tf_attr}><path class="ring" fill-rule="evenodd" d="{path_d}"/></g>\n'
        "  </g>\n"
        "</svg>\n"
    )


def write_png_ico(source: Image.Image, target_path: Path, sizes: tuple[int, ...] = ICO_SIZES) -> None:
    frames: list[tuple[int, bytes]] = []
    for s in sizes:
        resized = source.resize((s, s), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        resized.save(buf, format="PNG", optimize=True)
        frames.append((s, buf.getvalue()))
    header = struct.pack("<HHH", 0, 1, len(frames))
    dir_entries = bytearray()
    offset = 6 + 16 * len(frames)
    for s, payload in frames:
        dim = 0 if s >= 256 else s
        dir_entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(payload), offset))
        offset += len(payload)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    with target_path.open("wb") as f:
        f.write(header)
        f.write(dir_entries)
        for _, payload in frames:
            f.write(payload)


def write_png_icns(source: Image.Image, target_path: Path) -> None:
    """Write a valid Apple ICNS container using standard PNG OSType chunks."""
    chunks: list[tuple[bytes, bytes]] = []
    for ostype, size in (
        (b"icp4", 16),
        (b"icp5", 32),
        (b"icp6", 64),
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
        (b"ic10", 1024),
    ):
        resized = source.resize((size, size), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        resized.save(buf, format="PNG", optimize=True)
        chunks.append((ostype, buf.getvalue()))
    body = b"".join(ostype + struct.pack(">I", len(data) + 8) + data for ostype, data in chunks)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)


def save_png(im: Image.Image, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, format="PNG", optimize=True)


def build_preview(preview_path: Path, assets: dict[str, Image.Image]) -> None:
    cols = [
        ("Dark #07090F", (7, 9, 15)),
        ("Dark #15171A", (21, 23, 26)),
        ("Dark #242425", (36, 36, 37)),
        ("Light #DEE1E6", (222, 225, 230)),
        ("Light #EFECE5", (239, 236, 229)),
        ("Light #FFFFFF", (255, 255, 255)),
    ]
    rows = [
        ("favicon 16/32 (auto L/D)", "favicon_auto", 32),
        ("logo-dark (web cutout)", assets["logo_dark"], 72),
        ("logo-light (web cutout)", assets["logo_light"], 72),
        ("desktop rounded (512->72)", assets["desktop"], 72),
        ("tray 64 (auto L/D cutout)", "tray_auto", 40),
        ("ext 16 / 32 / 48 / 128", "ext_strip", 72),
        ("PWA any 512 (78% tile)", assets["pwa_any"], 72),
        ("PWA maskable circle crop", assets["maskable_circle"], 72),
        ("Android Adaptive circle crop", assets["android_circle"], 72),
        ("Android 13+ monochrome", assets["android_mono_vis"], 72),
        ("iOS Light 1024", assets["ios_light"], 72),
        ("iOS Dark cutout 1024", assets["ios_dark"], 72),
        ("iOS Tinted 1024", assets["ios_tinted"], 72),
        ("Harmony app 512", assets["harmony_app"], 72),
        ("Harmony splash cutout", assets["harmony_splash"], 72),
    ]
    lw, cw, rh, hh = 250, 128, 96, 40
    sheet = Image.new("RGBA", (lw + cw * len(cols), hh + rh * len(rows)), (26, 26, 30, 255))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default()
    for ci, (label, rgb) in enumerate(cols):
        x0 = lw + ci * cw
        draw.rectangle([x0, hh, x0 + cw - 1, sheet.height - 1], fill=(*rgb, 255))
        draw.text((x0 + 10, 14), label, fill=(235, 238, 245, 255), font=font)
    for ri, (label, img, px) in enumerate(rows):
        y0 = hh + ri * rh
        draw.text((12, y0 + rh // 2 - 6), label, fill=(225, 230, 238, 255), font=font)
        draw.line([(0, y0), (sheet.width, y0)], fill=(60, 64, 74, 255), width=1)
        for ci, (_, rgb) in enumerate(cols):
            cx = lw + ci * cw + cw // 2
            cy = y0 + rh // 2
            is_dark = (rgb[0] + rgb[1] + rgb[2]) / 3 < 128
            if img == "favicon_auto":
                s32 = assets["favicon_dark"] if is_dark else assets["favicon_light"]
                s16 = s32.resize((16, 16), Image.Resampling.LANCZOS)
                sheet.alpha_composite(s16, (cx - 28, cy - 8))
                sheet.alpha_composite(s32, (cx - 2, cy - 16))
            elif img == "tray_auto":
                t = assets["tray_dark"] if is_dark else assets["tray_light"]
                sheet.alpha_composite(t.resize((px, px), Image.Resampling.LANCZOS), (cx - px // 2, cy - px // 2))
            elif img == "ext_strip":
                # Show 16, 32, and 48 side-by-side at real pixel scale
                sheet.alpha_composite(assets["icon16"], (cx - 50, cy - 8))
                sheet.alpha_composite(assets["icon32"], (cx - 26, cy - 16))
                sheet.alpha_composite(assets["icon48"], (cx + 10, cy - 24))
            else:
                sample = img.convert("RGBA").resize((px, px), Image.Resampling.LANCZOS)
                sheet.alpha_composite(sample, (cx - px // 2, cy - px // 2))
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(preview_path, format="PNG", optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", type=Path, default=None)
    args = parser.parse_args()

    ring_b = load_ring_mask(MASK_PATH)
    cutout_light = render_cutout(ring_b, (0, 0, 0))
    cutout_dark = render_cutout(ring_b, (255, 255, 255))
    cutout_tinted = render_cutout(ring_b, (230, 230, 230))

    # 1. Web logos (pure Luker-style monochrome transparent cutout)
    logo_dark_512 = cutout_dark.resize((512, 512), Image.Resampling.LANCZOS)
    logo_light_512 = cutout_light.resize((512, 512), Image.Resampling.LANCZOS)
    save_png(logo_dark_512, ICONS_DIR / "logo-dark.png")
    save_png(logo_light_512, ICONS_DIR / "logo-light.png")
    shutil.copyfile(ICONS_DIR / "logo-dark.png", ICONS_DIR / "logo.png")

    # 2. Favicons (single smooth potrace path cutout SVGs + 32x32 PNGs)
    transform, path_d = trace_ring_svg_potrace(ring_b)
    (ICONS_DIR / "favicon.svg").write_text(build_cutout_svg(transform, path_d, light_fill="#000000"), encoding="utf-8")
    (ICONS_DIR / "favicon-dark.svg").write_text(build_cutout_svg(transform, path_d, light_fill="#ffffff"), encoding="utf-8")
    (ICONS_DIR / "logo.svg").write_text(
        build_cutout_svg(transform, path_d, light_fill="#000000", dark_fill="#ffffff"),
        encoding="utf-8",
    )
    favicon_light_32 = cutout_light.resize((FAVICON_PNG_SIZE, FAVICON_PNG_SIZE), Image.Resampling.LANCZOS)
    favicon_dark_32 = cutout_dark.resize((FAVICON_PNG_SIZE, FAVICON_PNG_SIZE), Image.Resampling.LANCZOS)
    save_png(favicon_light_32, ICONS_DIR / "favicon.png")
    save_png(favicon_dark_32, ICONS_DIR / "favicon-dark.png")

    # 3. Root fallback ICO (6 lossless PNG frames, monochrome black cutout, transparent backdrop)
    write_png_ico(cutout_light, ICONS_DIR / "favicon.ico", ICO_SIZES)

    # 4. PWA / Apple Touch Icons (opaque dark plate + 78% white cutout)
    apple_512 = None
    for size in APPLE_ICON_SIZES:
        tile = render_tile(cutout_dark, size, 0.78, DARK_TOP_RGB, DARK_BOT_RGB)
        save_png(tile, ICONS_DIR / f"apple-icon-{size}x{size}.png")
        if size == 512:
            apple_512 = tile

    # 5. PWA Maskable Icons (62% white cutout strictly inside W3C 80% safe circle)
    maskable_192 = render_tile(cutout_dark, 192, 0.62, DARK_TOP_RGB, DARK_BOT_RGB)
    maskable_512 = render_tile(cutout_dark, 512, 0.62, DARK_TOP_RGB, DARK_BOT_RGB)
    save_png(maskable_192, ICONS_DIR / "maskable-192x192.png")
    save_png(maskable_512, ICONS_DIR / "maskable-512x512.png")

    # 6. Desktop rounded dark-plate icons + exact extension/Tauri sizes + tray cutouts
    desktop_512 = render_rounded_tile(cutout_dark, 512, 0.72, DARK_TOP_RGB, DARK_BOT_RGB)
    desktop_1024 = render_rounded_tile(cutout_dark, 1024, 0.72, DARK_TOP_RGB, DARK_BOT_RGB)
    save_png(desktop_512, ICONS_DIR / "desktop-icon.png")
    ext_imgs = {}
    for size in EXT_ICON_SIZES:
        im = desktop_512.resize((size, size), Image.Resampling.LANCZOS)
        save_png(im, ICONS_DIR / f"icon-{size}.png")
        ext_imgs[size] = im

    tray_light = cutout_light.resize((64, 64), Image.Resampling.LANCZOS)
    tray_dark = cutout_dark.resize((64, 64), Image.Resampling.LANCZOS)
    save_png(tray_light, ICONS_DIR / "tray-icon.png")
    save_png(tray_dark, ICONS_DIR / "tray-icon-dark.png")

    # 7. Tauri desktop icons (exact PNGs + real 6-frame ICO + real Apple ICNS)
    tauri_dir = ROOT / "src-tauri" / "icons"
    save_png(ext_imgs[32], tauri_dir / "32x32.png")
    save_png(ext_imgs[128], tauri_dir / "128x128.png")
    save_png(ext_imgs[256], tauri_dir / "128x128@2x.png")
    write_png_ico(desktop_512, tauri_dir / "icon.ico", ICO_SIZES)
    write_png_icns(desktop_1024, tauri_dir / "icon.icns")

    # 8. VS Code extension exact 128x128 icon
    save_png(ext_imgs[128], ROOT / "apps" / "vscode-extension" / "icon.png")

    # 9. Android Adaptive Icon layers (432x432 = 108dp @ xxxhdpi, 66dp safe circle r=132px)
    android_fg = render_padded_rgba(cutout_dark, 432, 0.52)
    android_mono = render_monochrome_mask(ring_b, 432, 0.46)
    save_png(android_fg, ICONS_DIR / "android-foreground-432.png")
    save_png(android_mono, ICONS_DIR / "android-monochrome-432.png")

    # 10. iOS AppIcon 1024x1024 set (Light / Dark transparent cutout / Tinted)
    ios_light = render_tile(cutout_light, 1024, 0.80, (255, 255, 255), (255, 255, 255))
    ios_dark = render_padded_rgba(cutout_dark, 1024, 0.80)
    ios_tinted = render_tile(cutout_tinted, 1024, 0.80, (0, 0, 0), (0, 0, 0))
    save_png(ios_light, ICONS_DIR / "ios-light-1024.png")
    save_png(ios_dark, ICONS_DIR / "ios-dark-1024.png")
    save_png(ios_tinted, ICONS_DIR / "ios-tinted-1024.png")

    # 11. HarmonyOS NEXT launcher + splash cutout icons
    harmony_app = render_tile(cutout_dark, 512, 0.78, DARK_TOP_RGB, DARK_BOT_RGB)
    harmony_splash = logo_dark_512
    harmony_media = ROOT / "apps" / "harmony" / "entry" / "src" / "main" / "resources" / "base" / "media"
    save_png(harmony_app, ICONS_DIR / "harmony-app-icon.png")
    save_png(harmony_splash, ICONS_DIR / "harmony-start-window-icon.png")
    save_png(harmony_app, harmony_media / "app_icon.png")
    save_png(harmony_splash, harmony_media / "start_window_icon.png")

    if args.preview:
        a_comp = Image.new("RGBA", (432, 432), (21, 23, 26, 255))
        a_comp.alpha_composite(android_fg)
        a_crop = a_comp.crop((72, 72, 360, 360))
        a_mask = Image.fromarray(np.clip(np.rint(make_circle_mask(288) * 255.0), 0, 255).astype(np.uint8), mode="L")
        a_crop.putalpha(a_mask)

        m_comp = maskable_512.convert("RGBA")
        m_crop = m_comp.crop((51, 51, 461, 461))
        m_mask = Image.fromarray(np.clip(np.rint(make_circle_mask(410) * 255.0), 0, 255).astype(np.uint8), mode="L")
        m_crop.putalpha(m_mask)

        mono_vis = Image.new("RGBA", (432, 432), (168, 199, 250, 255))
        mono_vis.putalpha(android_mono.getchannel("A"))
        mono_crop = mono_vis.crop((72, 72, 360, 360))

        build_preview(
            args.preview,
            {
                "favicon_light": favicon_light_32,
                "favicon_dark": favicon_dark_32,
                "logo_dark": logo_dark_512,
                "logo_light": logo_light_512,
                "desktop": desktop_512,
                "tray_light": tray_light,
                "tray_dark": tray_dark,
                "icon16": ext_imgs[16],
                "icon32": ext_imgs[32],
                "icon48": ext_imgs[48],
                "pwa_any": apple_512,
                "maskable_circle": m_crop,
                "android_circle": a_crop,
                "android_mono_vis": mono_crop,
                "ios_light": ios_light,
                "ios_dark": ios_dark,
                "ios_tinted": ios_tinted,
                "harmony_app": harmony_app,
                "harmony_splash": harmony_splash,
            },
        )

    svg_sizes = {name: (ICONS_DIR / name).stat().st_size for name in ("favicon.svg", "favicon-dark.svg", "logo.svg")}
    print(f"[generate-icons] Emitted full PT-cutout Luker-style icon suite (plate {PLATE_BG_HEX}); SVGs={svg_sizes}")


if __name__ == "__main__":
    main()
