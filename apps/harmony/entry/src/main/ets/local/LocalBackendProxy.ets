import { http } from '@kit.NetworkKit';
import { webview } from '@kit.ArkWeb';
import { util } from '@kit.ArkTS';

export interface HarmonyProxyRequest {
  requestId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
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
    const extraData: string | ArrayBuffer | undefined = method === 'GET' || method === 'HEAD'
      ? undefined
      : req.bodyBase64
        ? new util.Base64Helper().decodeSync(req.bodyBase64).buffer
        : req.body;
    try {
      if (req.stream) {
        const decoder = util.TextDecoder.create('utf-8', { ignoreBOM: true });
        client.on('dataReceive', (chunk: ArrayBuffer) => {
          const text = decoder.decodeWithStream(new Uint8Array(chunk), { stream: true });
          const payload = JSON.stringify({ requestId: req.requestId, chunk: text, done: false });
          this.controller.runJavaScript(`window.__purelukerHarmonyStream && window.__purelukerHarmonyStream(${JSON.stringify(payload)})`);
        });
        const status = await client.requestInStream(req.url, {
          method,
          header: req.headers || {},
          extraData,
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
        extraData,
        expectDataType: http.HttpDataType.ARRAY_BUFFER,
        connectTimeout: 30000,
        readTimeout: 120000,
      });
      const outHeaders: Record<string, string> = {};
      if (resp.header && typeof resp.header === 'object') {
        const entries = Object.entries(resp.header as Record<string, Object>);
        for (const [k, v] of entries) {
          outHeaders[k.toLowerCase()] = String(v);
        }
      }
      const bytes = resp.result instanceof ArrayBuffer
        ? new Uint8Array(resp.result)
        : new util.TextEncoder().encodeInto(typeof resp.result === 'string' ? resp.result : JSON.stringify(resp.result));
      const base64 = new util.Base64Helper().encodeToStringSync(bytes);
      const bodyText = util.TextDecoder.create('utf-8', { ignoreBOM: true }).decodeToString(bytes);
      return JSON.stringify({
        status: resp.responseCode,
        headers: outHeaders,
        bodyBase64: base64,
        body: bodyText,
      });
    } catch (err) {
      return JSON.stringify({ status: 502, error: String(err) });
    } finally {
      client.destroy();
    }
  }
}
