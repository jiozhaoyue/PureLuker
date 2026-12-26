/**
 * PureLuker / PureTavern zero-retention, zero-disclosure stateless HTTPS/SSE relay.
 * - Zero persistence: no KV/D1/R2/DO/Cache API, no console logging, no observability traces.
 * - Zero backend disclosure: empty-body status codes only, strict response header allowlist,
 *   no service/version/auth-mode/error-detail leakage.
 * - Encrypted transit: HTTPS-only upstream by default (TLS on both client<->edge and edge<->upstream).
 * - Built-in SSRF protection (blocks localhost, RFC1918/ULA, link-local, metadata endpoints).
 * - Optional auth: PROXY_KEY / PURELUKER_PROXY_KEY or generic ES256/RS256 JWT_JWKS_URL.
 * - Fail-closed by default unless ALLOW_PUBLIC_RELAY="true" or an auth mechanism is configured.
 */

const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_COOLDOWN_MS = 30 * 1000;
const MAX_REQUEST_BYTES = 10 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 120 * 1000;

let jwksCache = { url: "", keys: new Map(), expiresAt: 0, lastFetchAt: 0 };

const STRIP_REQUEST_HEADERS = new Set([
  "host",
  "origin",
  "referer",
  "cookie",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "proxy-authorization",
  "x-pureluker-proxy-key",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "true-client-ip",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
]);

// Strict response header allowlist: drop every backend/upstream fingerprint header by default.
const ALLOW_RESPONSE_HEADERS = new Set([
  "content-type",
  "retry-after",
]);

function corsHeaders(request, env) {
  const configured = (env && env.ALLOWED_ORIGIN ? String(env.ALLOWED_ORIGIN) : "*").trim();
  const reqOrigin = request.headers.get("Origin") || "";
  let allowOrigin = "*";
  if (configured && configured !== "*") {
    const allowed = configured.split(",").map((s) => s.trim()).filter(Boolean);
    allowOrigin = allowed.includes(reqOrigin) ? reqOrigin : (allowed[0] || "*");
  }
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-PureLuker-Proxy-Key, Accept",
    "Access-Control-Expose-Headers": "Content-Type, Retry-After",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function securityHeaders() {
  return {
    "Cache-Control": "no-store, no-cache, private, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  };
}

function emptyResponse(status, request, env) {
  return new Response(null, {
    status,
    headers: {
      ...securityHeaders(),
      ...corsHeaders(request, env),
    },
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function base64UrlToBytes(input) {
  const norm = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64ToBytes(input) {
  const bin = atob(input);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isBlockedHostname(rawHost) {
  const host = String(rawHost || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map((n) => Number(n));
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return true;
  if (host.includes(":")) {
    if (host === "::" || host === "::1") return true;
    if (host.startsWith("fc") || host.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(host)) return true;
    if (host.includes("::ffff:")) return true;
  }
  return false;
}

function isHostAllowed(hostname, env) {
  const raw = (env && env.ALLOWED_HOSTS ? String(env.ALLOWED_HOSTS) : "").trim();
  if (!raw) return true;
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  const patterns = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const p of patterns) {
    if (p.startsWith("*.")) {
      const suffix = p.slice(1);
      if (host.endsWith(suffix) && host.length > suffix.length) return true;
    } else if (host === p) {
      return true;
    }
  }
  return false;
}

async function getJwksKey(jwksUrl, kid, forceRefresh) {
  const now = Date.now();
  if (jwksCache.url === jwksUrl && !forceRefresh && now < jwksCache.expiresAt) {
    const cached = jwksCache.keys.get(kid);
    if (cached) return cached;
  }
  if (jwksCache.url === jwksUrl && forceRefresh && now - jwksCache.lastFetchAt < JWKS_COOLDOWN_MS) {
    return jwksCache.keys.get(kid) || null;
  }
  const resp = await fetch(jwksUrl, {
    headers: { Accept: "application/json" },
    redirect: "error",
    cf: { cacheEverything: false, cacheTtl: 0 },
  });
  if (!resp.ok) throw new Error("jwks");
  const data = await resp.json();
  const list = Array.isArray(data && data.keys) ? data.keys : [];
  const nextKeys = new Map();
  for (const jwk of list) {
    if (!jwk || typeof jwk.kid !== "string" || ("d" in jwk)) continue;
    let algo = null;
    if (jwk.kty === "EC" && jwk.crv === "P-256" && jwk.alg === "ES256") {
      algo = { name: "ECDSA", namedCurve: "P-256" };
    } else if (jwk.kty === "RSA" && (jwk.alg === "RS256" || !jwk.alg)) {
      algo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    }
    if (!algo) continue;
    const key = await crypto.subtle.importKey("jwk", jwk, algo, false, ["verify"]);
    nextKeys.set(jwk.kid, { key, alg: jwk.alg || (jwk.kty === "EC" ? "ES256" : "RS256") });
  }
  jwksCache = { url: jwksUrl, keys: nextKeys, expiresAt: now + JWKS_TTL_MS, lastFetchAt: now };
  return nextKeys.get(kid) || null;
}

async function verifyGenericJwt(authHeader, env) {
  const jwksUrl = (env && env.JWT_JWKS_URL ? String(env.JWT_JWKS_URL) : "").trim();
  if (!jwksUrl) return { ok: true, skipped: true };
  if (!authHeader || !authHeader.startsWith("Bearer ")) return { ok: false };
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false };

  let header;
  let payload;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
  } catch {
    return { ok: false };
  }
  if ((header.alg !== "ES256" && header.alg !== "RS256") || typeof header.kid !== "string" || !header.kid) {
    return { ok: false };
  }

  let entry = await getJwksKey(jwksUrl, header.kid, false);
  if (!entry) entry = await getJwksKey(jwksUrl, header.kid, true);
  if (!entry) return { ok: false };

  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const sig = base64UrlToBytes(parts[2]);
  const verifyAlgo = header.alg === "ES256"
    ? { name: "ECDSA", hash: "SHA-256" }
    : { name: "RSASSA-PKCS1-v1_5" };
  const valid = await crypto.subtle.verify(verifyAlgo, entry.key, sig, signed);
  if (!valid) return { ok: false };

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || nowSec >= payload.exp) return { ok: false };
  if (typeof payload.nbf === "number" && nowSec < payload.nbf) return { ok: false };
  const expectedIss = (env && env.JWT_ISSUER ? String(env.JWT_ISSUER) : "").trim().replace(/\/+$/, "");
  if (expectedIss && String(payload.iss || "").replace(/\/+$/, "") !== expectedIss) return { ok: false };
  const expectedAud = (env && env.JWT_AUDIENCE ? String(env.JWT_AUDIENCE) : "").trim().replace(/\/+$/, "");
  if (expectedAud) {
    const aud = payload.aud;
    const okAud = Array.isArray(aud) ? aud.includes(expectedAud) : aud === expectedAud;
    if (!okAud) return { ok: false };
  }
  return { ok: true };
}

function authorizeStaticKey(request, env) {
  const staticKey = String((env && (env.PROXY_KEY || env.PURELUKER_PROXY_KEY)) || "").trim();
  if (!staticKey) return false;
  const headerKey = (request.headers.get("X-PureLuker-Proxy-Key") || "").trim();
  if (headerKey && timingSafeEqual(headerKey, staticKey)) return true;
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ") && timingSafeEqual(auth.slice(7).trim(), staticKey)) return true;
  return false;
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);

      if (request.method === "OPTIONS") {
        return emptyResponse(204, request, env);
      }

      if (request.method === "GET" && url.pathname === "/v1/health") {
        return emptyResponse(204, request, env);
      }

      if (request.method !== "POST" || url.pathname !== "/v1/proxy") {
        return emptyResponse(404, request, env);
      }

      const hasJwt = Boolean(env && String(env.JWT_JWKS_URL || "").trim());
      const hasStaticKey = Boolean(env && String(env.PROXY_KEY || env.PURELUKER_PROXY_KEY || "").trim());
      const publicRelay = String((env && env.ALLOW_PUBLIC_RELAY) || "").trim().toLowerCase() === "true";

      if (hasJwt) {
        try {
          const jwtRes = await verifyGenericJwt(request.headers.get("Authorization") || "", env);
          if (!jwtRes.ok) return emptyResponse(403, request, env);
        } catch {
          return emptyResponse(503, request, env);
        }
      } else if (hasStaticKey) {
        if (!authorizeStaticKey(request, env)) return emptyResponse(403, request, env);
      } else if (!publicRelay) {
        return emptyResponse(403, request, env);
      }

      const contentLen = Number(request.headers.get("content-length") || "0");
      if (Number.isFinite(contentLen) && contentLen > MAX_REQUEST_BYTES) {
        return emptyResponse(413, request, env);
      }

      const rawText = await request.text();
      if (rawText.length > MAX_REQUEST_BYTES) {
        return emptyResponse(413, request, env);
      }

      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        return emptyResponse(400, request, env);
      }

      const rawTarget = typeof (payload && payload.url) === "string" ? payload.url.trim() : "";
      if (!rawTarget) return emptyResponse(400, request, env);

      let targetUrl;
      try {
        targetUrl = new URL(rawTarget);
      } catch {
        return emptyResponse(400, request, env);
      }

      const allowHttp = String((env && env.ALLOW_INSECURE_HTTP) || "").trim().toLowerCase() === "true";
      if (targetUrl.protocol !== "https:" && !(allowHttp && targetUrl.protocol === "http:")) {
        return emptyResponse(403, request, env);
      }
      if (targetUrl.username || targetUrl.password) {
        return emptyResponse(400, request, env);
      }
      if (isBlockedHostname(targetUrl.hostname) || !isHostAllowed(targetUrl.hostname, env)) {
        return emptyResponse(403, request, env);
      }

      const method = (typeof (payload && payload.method) === "string" ? payload.method : "GET").toUpperCase();
      const allowedMethods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
      if (!allowedMethods.has(method)) {
        return emptyResponse(400, request, env);
      }

      const outHeaders = new Headers();
      if (payload && payload.headers && typeof payload.headers === "object" && !Array.isArray(payload.headers)) {
        for (const [k, v] of Object.entries(payload.headers)) {
          const lk = k.toLowerCase();
          if (
            STRIP_REQUEST_HEADERS.has(lk) ||
            lk.startsWith("sec-") ||
            lk.startsWith("proxy-") ||
            lk.startsWith("cf-") ||
            lk.startsWith("x-forwarded-")
          ) {
            continue;
          }
          if (typeof v === "string") outHeaders.set(k, v);
        }
      }

      let body;
      if (method !== "GET" && method !== "HEAD") {
        if (typeof (payload && payload.bodyBase64) === "string" && payload.bodyBase64.length > 0) {
          try {
            body = base64ToBytes(payload.bodyBase64);
          } catch {
            return emptyResponse(400, request, env);
          }
        } else if (typeof (payload && payload.body) === "string") {
          body = payload.body;
        }
      }

      const timeoutCtrl = new AbortController();
      const timer = setTimeout(() => timeoutCtrl.abort(), UPSTREAM_TIMEOUT_MS);
      const onClientAbort = () => timeoutCtrl.abort();
      if (request.signal) {
        if (request.signal.aborted) {
          clearTimeout(timer);
          return emptyResponse(499, request, env);
        }
        request.signal.addEventListener("abort", onClientAbort, { once: true });
      }

      let upstream;
      try {
        upstream = await fetch(targetUrl.toString(), {
          method,
          headers: outHeaders,
          body,
          redirect: "manual",
          signal: timeoutCtrl.signal,
          cf: { cacheEverything: false, cacheTtl: 0 },
        });
      } catch {
        return emptyResponse(502, request, env);
      } finally {
        clearTimeout(timer);
        if (request.signal) request.signal.removeEventListener("abort", onClientAbort);
      }

      const respHeaders = new Headers(securityHeaders());
      for (const [k, v] of upstream.headers.entries()) {
        if (ALLOW_RESPONSE_HEADERS.has(k.toLowerCase())) {
          respHeaders.set(k, v);
        }
      }
      const cors = corsHeaders(request, env);
      for (const [k, v] of Object.entries(cors)) respHeaders.set(k, v);

      return new Response(upstream.body, {
        status: upstream.status,
        headers: respHeaders,
      });
    } catch {
      return emptyResponse(500, request, env);
    }
  },
};
