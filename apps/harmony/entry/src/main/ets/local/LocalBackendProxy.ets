import { http } from '@kit.NetworkKit';
import { webview } from '@kit.ArkWeb';

export interface HarmonyProxyRequest {
  requestId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  stream?: boolean;
}

/**
 * PureLuker HarmonyOS NEXT Thin-Shell NetworkKit Forwarder.
 * Strictly forwards HTTP/SSE requests from ArkWeb without any provider/business logic.
 */
export class LocalBackendProxy {
  private controller: webview.WebviewController;

  constructor(controller: webview.WebviewController) {
    this.controller = controller;
  }

  public async forward(rawJson: string): Promise<string> {
    const req = JSON.parse(rawJson) as HarmonyProxyRequest;
    if (!req.url || (!req.url.startsWith('http://') && !req.url.startsWith('https://'))) {
      return JSON.stringify({ status: 400, error: 'Invalid URL' });
    }

    const client = http.createHttp();
    const method = (req.method || 'POST').toUpperCase() as http.RequestMethod;
    try {
      if (req.stream) {
        client.on('dataReceive', (chunk: ArrayBuffer) => {
          const text = String.fromCharCode(...new Uint8Array(chunk));
          const payload = JSON.stringify({ requestId: req.requestId, chunk: text, done: false });
          this.controller.runJavaScript(`window.__purelukerHarmonyStream && window.__purelukerHarmonyStream(${JSON.stringify(payload)})`);
        });
        const status = await client.requestInStream(req.url, {
          method,
          header: req.headers || {},
          extraData: method === 'GET' || method === 'HEAD' ? undefined : req.body,
          connectTimeout: 30000,
          readTimeout: 0,
        });
        const donePayload = JSON.stringify({ requestId: req.requestId, done: true });
        this.controller.runJavaScript(`window.__purelukerHarmonyStream && window.__purelukerHarmonyStream(${JSON.stringify(donePayload)})`);
        return JSON.stringify({ status });
      }

      const resp = await client.request(req.url, {
        method,
        header: req.headers || {},
        extraData: method === 'GET' || method === 'HEAD' ? undefined : req.body,
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: 30000,
        readTimeout: 120000,
      });
      return JSON.stringify({
        status: resp.responseCode,
        body: typeof resp.result === 'string' ? resp.result : JSON.stringify(resp.result),
      });
    } catch (err) {
      return JSON.stringify({ status: 502, error: String(err) });
    } finally {
      client.destroy();
    }
  }
}
