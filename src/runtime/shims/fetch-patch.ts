/**
 * Browser-safe replacement for upstream `.upstream/src/fetch-patch.js`.
 * Upstream patches `globalThis.fetch` for Node `--jitless` WASM limitations and `file://` `.wasm` reads;
 * in PureLuker browser runtime, `pureluker-shim.js` already owns `globalThis.fetch` routing and
 * secondary wrapping of `globalThis.fetch` inside the bundled backend causes duplicate fetch wrappers
 * in stack traces and unnecessary proxy re-entry.
 */
export {};
