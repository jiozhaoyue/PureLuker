# PureLuker Browser Extension (MV3) & Userscript

Thin-shell browser launcher and same-origin `pure`/`host` mode switcher (`AGPL-3.0-only`).

- **Chromium (Chrome / Edge / Brave)**: `PureLuker-<ver>-browser-ext-chromium.zip` (unzip and load unpacked via `chrome://extensions` with Developer Mode enabled).
- **Firefox**: `PureLuker-<ver>-browser-ext-firefox.zip` (MV3 with `browser_specific_settings.gecko`).
- **Userscript (Tampermonkey / Violentmonkey)**: `PureLuker-<ver>-userscript.user.js` (unminified readable JS, `@run-at document-start`, `@grant none`).

## What It Presents

1. **Popup Panel (dark theme, `320px`)**:
   - Configure and save your PureLuker URL (GitHub Pages or self-hosted).
   - One-click open `PureLuker` or `PureTavern` (`/st/`) in a browser tab.
   - One-click switch `?pureluker=pure` / `?pureluker=host` on the active same-origin tab.
   - Footer links to `Source`, `LICENSE` (`AGPL-3.0-only`), and `THIRD_PARTY_NOTICES.txt`.
2. **Bundled `content/pure-shim.js`**: unminified parasitic shim built directly from `src/shim/entry.ts` (zero site-specific private bridge code).
3. **No background service worker**: zero idle background memory footprint.

## Build & Verify

```bash
npm run build:browser-extras
```
