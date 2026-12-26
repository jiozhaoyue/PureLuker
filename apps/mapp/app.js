(function () {
  "use strict";

  var titleEl = document.getElementById("pl-mapp-title");
  var descEl = document.getElementById("pl-mapp-desc");
  var metaEl = document.getElementById("pl-mapp-meta");
  var statusEl = document.getElementById("pl-mapp-status");
  var mountEl = document.getElementById("pl-mapp-mount");

  function setStatus(text, isError, meta) {
    if (descEl) {
      descEl.textContent = text;
      descEl.className = isError ? "pl-mapp-desc pl-mapp-error" : "pl-mapp-desc";
    }
    if (metaEl && typeof meta === "string") {
      metaEl.textContent = meta;
    }
  }

  function encodeBase64(bytes) {
    var chunks = [];
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + step)));
    }
    return btoa(chunks.join(""));
  }

  function getSdk() {
    if (globalThis.miniApp) return globalThis.miniApp;
    return null;
  }

  function createStorageAdapter(sdk) {
    var cache = new Map();
    var canRead = sdk.permissions && sdk.permissions.has("storage.read");
    var canWrite = sdk.permissions && sdk.permissions.has("storage.write");

    function hydrate() {
      if (!canRead || !sdk.localStorage || typeof sdk.localStorage.exportData !== "function") {
        return Promise.resolve();
      }
      return sdk.localStorage.exportData().then(function (snapshot) {
        if (snapshot && Array.isArray(snapshot.entries)) {
          for (var i = 0; i < snapshot.entries.length; i++) {
            var entry = snapshot.entries[i];
            if (Array.isArray(entry) && entry.length === 2) {
              cache.set(String(entry[0]), String(entry[1]));
            }
          }
        }
      }).catch(function () {});
    }

    var adapter = {
      hydrate: hydrate,
      getItem: function (key) {
        return cache.has(key) ? cache.get(key) : null;
      },
      setItem: function (key, value) {
        var k = String(key);
        var v = String(value);
        cache.set(k, v);
        if (canWrite && sdk.localStorage && typeof sdk.localStorage.setItem === "function") {
          Promise.resolve(sdk.localStorage.setItem(k, v)).catch(function () {});
        }
      },
      removeItem: function (key) {
        var k = String(key);
        cache.delete(k);
        if (canWrite && sdk.localStorage && typeof sdk.localStorage.removeItem === "function") {
          Promise.resolve(sdk.localStorage.removeItem(k)).catch(function () {});
        }
      },
      clear: function () {
        cache.clear();
        if (canWrite && sdk.localStorage && typeof sdk.localStorage.clear === "function") {
          Promise.resolve(sdk.localStorage.clear()).catch(function () {});
        }
      },
    };
    return adapter;
  }

  function createProxyBridge(sdk) {
    var hasNetwork = sdk.permissions && sdk.permissions.has("network.request");

    function proxyFetch(targetUrl, init) {
      if (!hasNetwork || !sdk.http) {
        return Promise.reject(new Error("MAPP_PERMISSION_DENIED: network.request"));
      }
      var opts = init || {};
      var method = String(opts.method || "GET").toUpperCase();
      var headers = {};
      if (opts.headers && typeof opts.headers === "object") {
        if (typeof opts.headers.forEach === "function") {
          opts.headers.forEach(function (v, k) { headers[k] = String(v); });
        } else {
          var keys = Object.keys(opts.headers);
          for (var i = 0; i < keys.length; i++) {
            headers[keys[i]] = String(opts.headers[keys[i]]);
          }
        }
      }
      var payload = {
        url: String(targetUrl),
        method: method,
        headers: headers,
      };
      if (method !== "GET" && method !== "HEAD" && opts.body !== undefined && opts.body !== null) {
        if (typeof opts.body === "string") {
          payload.body = opts.body;
        } else if (opts.body instanceof Uint8Array) {
          payload.bodyBase64 = encodeBase64(opts.body);
        } else if (opts.body instanceof ArrayBuffer) {
          payload.bodyBase64 = encodeBase64(new Uint8Array(opts.body));
        }
      }

      if (typeof sdk.http.stream === "function") {
        return sdk.http.stream("proxy", {
          json: payload,
          signal: opts.signal,
        }).then(function (streamRes) {
          var respHeaders = new Headers(streamRes.headers || {});
          return new Response(streamRes.body, {
            status: streamRes.status,
            headers: respHeaders,
          });
        });
      }

      return sdk.http.request("proxy", {
        json: payload,
        responseType: "bytes",
        signal: opts.signal,
      }).then(function (res) {
        var respHeaders = new Headers(res.headers || {});
        return new Response(res.body, {
          status: res.status,
          headers: respHeaders,
        });
      });
    }

    return {
      transport: "mapp-proxy-bridge",
      capabilities: function () {
        return { crossOriginHttp: Boolean(hasNetwork), streaming: true };
      },
      fetch: proxyFetch,
    };
  }

  async function decompressPayload(bytes) {
    if (typeof DecompressionStream === "function") {
      var ds = new DecompressionStream("gzip");
      var writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      var resp = new Response(ds.readable);
      return await resp.text();
    }
    throw new Error("API_UNSUPPORTED: DecompressionStream gzip unavailable");
  }

  async function boot() {
    var sdk = getSdk();
    if (!sdk) {
      setStatus("未检测到 Discourse miniApp SDK 运行环境。", true, "请在社区 mapp 沙箱中运行此 app.zip。");
      return;
    }

    try {
      await sdk.ready;
    } finally {
      if (sdk.lifecycle && typeof sdk.lifecycle.ready === "function") {
        sdk.lifecycle.ready().catch(function () {});
      }
    }

    var strings = await sdk.assets.readJson("strings.json").catch(function () {
      return { appName: "PureLuker" };
    });
    if (titleEl && strings && strings.appName) {
      titleEl.textContent = String(strings.appName);
    }

    var storage = createStorageAdapter(sdk);
    await storage.hydrate();
    globalThis.__PURELUKER_MAPP_STORAGE__ = storage;
    globalThis.__HOST_BRIDGE__ = createProxyBridge(sdk);

    setStatus("正在读取并校验离线前端载荷...", false, (strings.brand || "PureLuker") + " · " + (strings.gateway || ""));
    var gzBytes = await sdk.assets.readBytes("assets/payload.bin");
    var htmlText = await decompressPayload(gzBytes);

    if (mountEl) {
      globalThis.__PURELUKER_MAPP_HTML__ = htmlText;
      mountEl.textContent = "";
      var readyBox = document.createElement("div");
      readyBox.className = "pl-mapp-card";
      var h = document.createElement("div");
      h.className = "pl-mapp-title";
      h.textContent = String(strings.appName || "PureLuker") + " 已就绪";
      var p = document.createElement("div");
      p.className = "pl-mapp-desc";
      p.textContent =
        "离线核心载荷（" +
        (gzBytes.byteLength / (1024 * 1024)).toFixed(2) +
        " MiB gzip / " +
        (htmlText.length / (1024 * 1024)).toFixed(2) +
        " MiB HTML）与无状态代理桥接已完成挂载。";
      var m = document.createElement("div");
      m.className = "pl-mapp-meta";
      m.textContent = "Transport: mapp-proxy-bridge · Storage: sdk.localStorage · Gateway: " + String(strings.gateway || "configured");
      readyBox.appendChild(h);
      readyBox.appendChild(p);
      readyBox.appendChild(m);
      mountEl.appendChild(readyBox);
    }

    if (statusEl) {
      statusEl.className = "pl-mapp-status pl-mapp-hidden";
    }
  }

  boot().catch(function (err) {
    setStatus("启动失败: " + (err && err.message ? err.message : String(err)), true);
  });
})();
