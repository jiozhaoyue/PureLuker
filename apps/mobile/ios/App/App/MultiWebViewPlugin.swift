import Foundation
import Capacitor
import WebKit

/// PureLuker iOS Generic Multi-WebView Primitive.
/// Zero business logic; on-demand WKWebView lifecycle with idle auto-destroy and message bridge.
@objc(MultiWebViewPlugin)
public class MultiWebViewPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    public let identifier = "PureLukerMultiWebView"
    public let jsName = "PureLukerMultiWebView"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "injectScript", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "postMessage", returnType: CAPPluginReturnPromise),
    ]

    private var webViews: [String: WKWebView] = [:]
    private var idleWorkItems: [String: DispatchWorkItem] = [:]

    @objc func open(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty,
              let urlStr = call.getString("url"), let url = URL(string: urlStr),
              url.scheme == "http" || url.scheme == "https" else {
            call.reject("Invalid id or url")
            return
        }
        let visible = call.getBool("visible") ?? false
        let uaMode = call.getString("userAgentMode") ?? "chrome"
        let idleTimeoutMs = call.getInt("idleTimeoutMs") ?? 600_000

        DispatchQueue.main.async {
            if let existing = self.webViews[id] {
                existing.isHidden = !visible
            } else {
                let config = WKWebViewConfiguration()
                config.userContentController.add(self, name: "PureLukerWvHost")
                let bridgeScript = WKUserScript(
                    source: "window.__PURELUKER_WV_CHILD_ID__ = \(self.jsQuote(id)); window.__PURELUKER_WV_POST_TO_HOST__ = function(p){ window.webkit?.messageHandlers?.PureLukerWvHost?.postMessage({ id: \(self.jsQuote(id)), payload: typeof p === 'string' ? p : JSON.stringify(p) }); };",
                    injectionTime: .atDocumentStart,
                    forMainFrameOnly: false
                )
                config.userContentController.addUserScript(bridgeScript)

                let frame = self.bridge?.viewController?.view.bounds ?? UIScreen.main.bounds
                let wv = WKWebView(frame: frame, configuration: config)
                if uaMode == "desktop" || uaMode == "chrome" {
                    wv.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
                }
                wv.isHidden = !visible
                self.bridge?.viewController?.view.addSubview(wv)
                self.webViews[id] = wv
                wv.load(URLRequest(url: url))
            }
            self.scheduleIdleDestroy(id: id, timeoutMs: idleTimeoutMs)
            call.resolve()
        }
    }

    @objc func show(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing id"); return }
        DispatchQueue.main.async {
            guard let wv = self.webViews[id] else { call.reject("WebView not found"); return }
            wv.isHidden = false
            wv.superview?.bringSubviewToFront(wv)
            call.resolve()
        }
    }

    @objc func hide(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing id"); return }
        DispatchQueue.main.async {
            guard let wv = self.webViews[id] else { call.reject("WebView not found"); return }
            wv.isHidden = true
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            self.destroyWebView(id: id)
            call.resolve()
        }
    }

    @objc func injectScript(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing id"); return }
        let code = call.getString("code") ?? ""
        DispatchQueue.main.async {
            guard let wv = self.webViews[id] else { call.reject("WebView not found"); return }
            wv.evaluateJavaScript(code, completionHandler: nil)
            call.resolve()
        }
    }

    @objc func postMessage(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing id"); return }
        let payload = call.getString("payload") ?? ""
        DispatchQueue.main.async {
            guard let wv = self.webViews[id] else { call.reject("WebView not found"); return }
            let js = "window.dispatchEvent(new CustomEvent('pureluker-wv-host-message', { detail: \(self.jsQuote(payload)) }));"
            wv.evaluateJavaScript(js, completionHandler: nil)
            call.resolve()
        }
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? String else { return }
        let payload = body["payload"] as? String ?? ""
        self.notifyListeners("wvMessage", data: ["id": id, "payload": payload])
    }

    private func scheduleIdleDestroy(id: String, timeoutMs: Int) {
        idleWorkItems[id]?.cancel()
        idleWorkItems.removeValue(forKey: id)
        guard timeoutMs > 0 else { return }
        let item = DispatchWorkItem { [weak self] in
            self?.destroyWebView(id: id)
        }
        idleWorkItems[id] = item
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: item)
    }

    private func destroyWebView(id: String) {
        idleWorkItems[id]?.cancel()
        idleWorkItems.removeValue(forKey: id)
        if let wv = webViews.removeValue(forKey: id) {
            wv.configuration.userContentController.removeScriptMessageHandler(forName: "PureLukerWvHost")
            wv.stopLoading()
            wv.removeFromSuperview()
        }
    }

    private func jsQuote(_ str: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [str]),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }
}
