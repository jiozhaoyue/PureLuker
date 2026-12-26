import { describe, it, expect, afterEach } from "vitest";
import { smartFetch, smartFetchResponse } from "../src/shim/smart-fetch.js";

describe("smartFetch RFC 2606 *.invalid virtual host bypass", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("routes *.invalid requests to live globalThis.fetch even when a CORS proxy is configured", async () => {
    let seenUrl = "";
    let seenMethod = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seenMethod = init?.method || "GET";
      return new Response(JSON.stringify({ ok: true, bridge: "virtual" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const res = await smartFetch("https://aistudiobridge.invalid/v1/models", {
      method: "GET",
      proxyUrl: "https://proxy.example.workers.dev",
      proxyKey: "secret",
    });
    expect(res.ok).toBe(true);
    expect(res.json()).toEqual({ ok: true, bridge: "virtual" });
    expect(seenUrl).toBe("https://aistudiobridge.invalid/v1/models");
    expect(seenMethod).toBe("GET");
  });

  it("streams *.invalid responses via live globalThis.fetch in smartFetchResponse", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("data: {\"ok\":true}\n\ndata: [DONE]\n\n", {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as typeof fetch;

    const res = await smartFetchResponse("https://aistudiobridge.invalid/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gemini-2.5-pro", stream: true, messages: [] }),
      proxyUrl: "https://proxy.example.workers.dev",
    });
    expect(called).toBe(true);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("[DONE]");
  });
});
