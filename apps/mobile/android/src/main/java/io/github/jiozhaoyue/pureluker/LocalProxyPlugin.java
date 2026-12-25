package io.github.jiozhaoyue.pureluker;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * PureLuker Android Thin-Shell HTTP/SSE Bridge.
 * Zero provider/business logic — strictly forwards WebView requests via HttpURLConnection.
 */
@CapacitorPlugin(name = "PureLukerProxy")
public class LocalProxyPlugin extends Plugin {
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void forward(PluginCall call) {
        final String targetUrl = call.getString("url");
        final String method = call.getString("method", "POST");
        final String body = call.getString("body", null);
        final String requestId = call.getString("requestId", "");
        final boolean stream = call.getBoolean("stream", false);
        final JSObject headers = call.getObject("headers", new JSObject());

        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            call.reject("Invalid target URL");
            return;
        }

        executor.submit(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(targetUrl).openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(0);
                conn.setDoInput(true);

                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = headers.getString(k);
                    if (v != null) conn.setRequestProperty(k, v);
                }

                if (body != null && !"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                }

                int status = conn.getResponseCode();
                InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();

                if (stream) {
                    JSObject started = new JSObject();
                    started.put("status", status);
                    call.resolve(started);

                    if (is != null) {
                        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                            String line;
                            while ((line = reader.readLine()) != null) {
                                JSObject evt = new JSObject();
                                evt.put("requestId", requestId);
                                evt.put("chunk", line + "\n");
                                evt.put("done", false);
                                notifyListeners("streamChunk", evt);
                            }
                        }
                    }
                    JSObject doneEvt = new JSObject();
                    doneEvt.put("requestId", requestId);
                    doneEvt.put("done", true);
                    notifyListeners("streamChunk", doneEvt);
                } else {
                    StringBuilder sb = new StringBuilder();
                    if (is != null) {
                        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                            char[] buf = new char[4096];
                            int n;
                            while ((n = reader.read(buf)) != -1) {
                                sb.append(buf, 0, n);
                            }
                        }
                    }
                    JSObject ret = new JSObject();
                    ret.put("status", status);
                    ret.put("body", sb.toString());
                    call.resolve(ret);
                }
            } catch (Exception e) {
                if (stream) {
                    JSObject errEvt = new JSObject();
                    errEvt.put("requestId", requestId);
                    errEvt.put("done", true);
                    errEvt.put("error", e.getMessage());
                    notifyListeners("streamChunk", errEvt);
                } else {
                    call.reject("Upstream error: " + e.getMessage());
                }
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
