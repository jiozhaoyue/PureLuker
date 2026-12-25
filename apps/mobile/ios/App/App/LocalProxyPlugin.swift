import Foundation
import Capacitor

/// PureLuker iOS Thin-Shell HTTP/SSE Bridge.
/// Zero provider/business logic — strictly forwards WebView requests via URLSession.
@objc(LocalProxyPlugin)
public class LocalProxyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PureLukerProxy"
    public let jsName = "PureLukerProxy"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "forward", returnType: CAPPluginReturnPromise)
    ]

    @objc func forward(_ call: CAPPluginCall) {
        guard let urlStr = call.getString("url"), let url = URL(string: urlStr) else {
            call.reject("Invalid target URL")
            return
        }
        let method = call.getString("method") ?? "POST"
        let headers = call.getObject("headers") as? [String: String] ?? [:]
        let body = call.getString("body")
        let requestId = call.getString("requestId") ?? ""
        let stream = call.getBool("stream") ?? false

        var req = URLRequest(url: url)
        req.httpMethod = method
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        if let body = body, method.uppercased() != "GET", method.uppercased() != "HEAD" {
            req.httpBody = body.data(using: .utf8)
        }

        Task {
            do {
                if stream {
                    let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                    let status = (resp as? HTTPURLResponse)?.statusCode ?? 200
                    call.resolve(["status": status])
                    var lineBuf = Data()
                    for try await byte in bytes {
                        lineBuf.append(byte)
                        if byte == 0x0A { // preserve empty lines required for SSE event boundaries
                            if let line = String(data: lineBuf, encoding: .utf8) {
                                self.notifyListeners("streamChunk", data: [
                                    "requestId": requestId,
                                    "chunk": line,
                                    "done": false
                                ])
                            }
                            lineBuf.removeAll(keepingCapacity: true)
                        }
                    }
                    if !lineBuf.isEmpty, let tail = String(data: lineBuf, encoding: .utf8) {
                        self.notifyListeners("streamChunk", data: [
                            "requestId": requestId,
                            "chunk": tail,
                            "done": false
                        ])
                    }
                    self.notifyListeners("streamChunk", data: [
                        "requestId": requestId,
                        "done": true
                    ])
                } else {
                    let (data, resp) = try await URLSession.shared.data(for: req)
                    let httpResp = resp as? HTTPURLResponse
                    let status = httpResp?.statusCode ?? 200
                    var respHeaders: [String: String] = [:]
                    if let all = httpResp?.allHeaderFields {
                        for (k, v) in all {
                            respHeaders[String(describing: k).lowercased()] = String(describing: v)
                        }
                    }
                    let text = String(data: data, encoding: .utf8) ?? ""
                    call.resolve([
                        "status": status,
                        "headers": respHeaders,
                        "bodyBase64": data.base64EncodedString(),
                        "body": text
                    ])
                }
            } catch {
                if stream {
                    self.notifyListeners("streamChunk", data: [
                        "requestId": requestId,
                        "done": true,
                        "error": error.localizedDescription
                    ])
                } else {
                    call.reject("Upstream error: \(error.localizedDescription)")
                }
            }
        }
    }
}
