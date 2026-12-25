package io.github.jiozhaoyue.pureluker;

import android.annotation.SuppressLint;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * PureLuker Android Generic Multi-WebView Primitive.
 * Zero business logic; on-demand secondary WebView instances with standard Chrome UA option and idle auto-destroy.
 */
@CapacitorPlugin(name = "PureLukerMultiWebView")
public class MultiWebViewPlugin extends Plugin {
    private final Map<String, WebView> webViews = new ConcurrentHashMap<>();
    private final Map<String, Runnable> idleRunnables = new ConcurrentHashMap<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void open(PluginCall call) {
        final String id = call.getString("id");
        final String url = call.getString("url");
        final boolean visible = call.getBoolean("visible", false);
        final String uaMode = call.getString("userAgentMode", "chrome");
        final long idleTimeoutMs = call.getInt("idleTimeoutMs", 600000);

        if (id == null || id.isEmpty() || url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
            call.reject("Invalid id or url");
            return;
        }

        mainHandler.post(() -> {
            try {
                WebView wv = webViews.get(id);
                if (wv == null) {
                    wv = new WebView(getContext());
                    WebSettings settings = wv.getSettings();
                    settings.setJavaScriptEnabled(true);
                    settings.setDomStorageEnabled(true);
                    settings.setDatabaseEnabled(true);
                    if ("chrome".equals(uaMode) || "desktop".equals(uaMode)) {
                        String ua = settings.getUserAgentString();
                        if (ua != null) {
                            ua = ua.replace("; wv", "").replace("Version/4.0 ", "");
                            settings.setUserAgentString(ua);
                        }
                    }
                    final String quotedId = JSONObject.quote(id);
                    final String injectBridge = "window.__HOST_WEBVIEW_ID__ = " + quotedId + ";"
                            + "window.__HOST_WEBVIEW_POST__ = function(p) {"
                            + "  try { window.PureLukerWvHost && window.PureLukerWvHost.postMessage(typeof p === 'string' ? p : JSON.stringify(p)); } catch (_) {}"
                            + "};";
                    wv.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageStarted(WebView view, String pageUrl, android.graphics.Bitmap favicon) {
                            super.onPageStarted(view, pageUrl, favicon);
                            view.evaluateJavascript(injectBridge, null);
                        }

                        @Override
                        public void onPageFinished(WebView view, String pageUrl) {
                            super.onPageFinished(view, pageUrl);
                            view.evaluateJavascript(injectBridge, null);
                        }
                    });
                    wv.addJavascriptInterface(new HostBridge(id), "PureLukerWvHost");

                    ViewGroup root = (ViewGroup) getActivity().findViewById(android.R.id.content);
                    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                    );
                    wv.setVisibility(visible ? View.VISIBLE : View.GONE);
                    root.addView(wv, lp);
                    webViews.put(id, wv);
                    wv.loadUrl(url);
                } else {
                    wv.setVisibility(visible ? View.VISIBLE : View.GONE);
                }
                scheduleIdleDestroy(id, idleTimeoutMs);
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to open WebView: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void show(PluginCall call) {
        final String id = call.getString("id");
        mainHandler.post(() -> {
            WebView wv = id == null ? null : webViews.get(id);
            if (wv == null) { call.reject("WebView not found"); return; }
            wv.setVisibility(View.VISIBLE);
            wv.bringToFront();
            call.resolve();
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        final String id = call.getString("id");
        mainHandler.post(() -> {
            WebView wv = id == null ? null : webViews.get(id);
            if (wv == null) { call.reject("WebView not found"); return; }
            wv.setVisibility(View.GONE);
            call.resolve();
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        final String id = call.getString("id");
        mainHandler.post(() -> {
            if (id != null) destroyWebView(id);
            call.resolve();
        });
    }

    @PluginMethod
    public void injectScript(PluginCall call) {
        final String id = call.getString("id");
        final String code = call.getString("code", "");
        mainHandler.post(() -> {
            WebView wv = id == null ? null : webViews.get(id);
            if (wv == null) { call.reject("WebView not found"); return; }
            wv.evaluateJavascript(code, null);
            call.resolve();
        });
    }

    @PluginMethod
    public void postMessage(PluginCall call) {
        final String id = call.getString("id");
        final String payload = call.getString("payload", "");
        mainHandler.post(() -> {
            WebView wv = id == null ? null : webViews.get(id);
            if (wv == null) { call.reject("WebView not found"); return; }
            String quoted = JSONObject.quote(payload);
            wv.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('host-webview-message', { detail: " + quoted + " }));",
                    null
            );
            call.resolve();
        });
    }

    private void scheduleIdleDestroy(final String id, long timeoutMs) {
        Runnable prev = idleRunnables.remove(id);
        if (prev != null) mainHandler.removeCallbacks(prev);
        if (timeoutMs <= 0) return;
        Runnable task = () -> destroyWebView(id);
        idleRunnables.put(id, task);
        mainHandler.postDelayed(task, timeoutMs);
    }

    private void destroyWebView(String id) {
        Runnable prev = idleRunnables.remove(id);
        if (prev != null) mainHandler.removeCallbacks(prev);
        WebView wv = webViews.remove(id);
        if (wv != null) {
            ViewGroup parent = (ViewGroup) wv.getParent();
            if (parent != null) parent.removeView(wv);
            wv.stopLoading();
            wv.destroy();
        }
    }

    private class HostBridge {
        private final String id;
        HostBridge(String id) { this.id = id; }

        @JavascriptInterface
        public void postMessage(String payload) {
            JSObject evt = new JSObject();
            evt.put("id", id);
            evt.put("payload", payload);
            notifyListeners("wvMessage", evt);
        }
    }
}
