import { webview } from '@kit.ArkWeb';

export interface MultiWvInstanceState {
  id: string;
  url: string;
  visible: boolean;
  controller: webview.WebviewController;
  timerId?: number;
}

/**
 * PureLuker HarmonyOS Generic Multi-WebView Bridge (ArkWeb).
 * Zero business logic; on-demand ArkWeb instances with idle auto-destroy and host message forwarding.
 */
export class MultiWebViewBridge {
  private hostController: webview.WebviewController;
  private instances: Map<string, MultiWvInstanceState> = new Map();
  private onStateChanged?: (items: MultiWvInstanceState[]) => void;

  constructor(hostController: webview.WebviewController, onStateChanged?: (items: MultiWvInstanceState[]) => void) {
    this.hostController = hostController;
    this.onStateChanged = onStateChanged;
  }

  private emitState(): void {
    if (this.onStateChanged) {
      this.onStateChanged(Array.from(this.instances.values()));
    }
  }

  open(id: string, url: string, optsJson: string): void {
    if (!id || (!url.startsWith('http://') && !url.startsWith('https://'))) return;
    let visible = false;
    let idleTimeoutMs = 600000;
    try {
      const parsed = JSON.parse(optsJson || '{}') as Record<string, Object>;
      visible = Boolean(parsed['visible']);
      if (typeof parsed['idleTimeoutMs'] === 'number') {
        idleTimeoutMs = parsed['idleTimeoutMs'] as number;
      }
    } catch {}

    let item = this.instances.get(id);
    if (!item) {
      item = {
        id,
        url,
        visible,
        controller: new webview.WebviewController(),
      };
      this.instances.set(id, item);
    } else {
      const urlChanged = item.url !== url;
      item.url = url;
      item.visible = visible;
      if (urlChanged) {
        try {
          item.controller.loadUrl(url);
        } catch {}
      }
    }

    if (item.timerId !== undefined) clearTimeout(item.timerId);
    if (idleTimeoutMs > 0) {
      item.timerId = setTimeout(() => this.close(id), idleTimeoutMs);
    }
    this.emitState();
  }

  show(id: string): void {
    const item = this.instances.get(id);
    if (!item) return;
    item.visible = true;
    this.emitState();
  }

  hide(id: string): void {
    const item = this.instances.get(id);
    if (!item) return;
    item.visible = false;
    this.emitState();
  }

  close(id: string): void {
    const item = this.instances.get(id);
    if (!item) return;
    if (item.timerId !== undefined) clearTimeout(item.timerId);
    this.instances.delete(id);
    this.emitState();
  }

  injectScript(id: string, code: string): void {
    const item = this.instances.get(id);
    if (!item) return;
    try {
      item.controller.runJavaScript(code);
    } catch {}
  }

  postMessage(id: string, payload: string): void {
    const item = this.instances.get(id);
    if (!item) return;
    try {
      const escaped = JSON.stringify(payload);
      item.controller.runJavaScript(
        `window.dispatchEvent(new CustomEvent('host-webview-message', { detail: ${escaped} }));`,
      );
    } catch {}
  }

  forwardToHost(id: string, payload: string): void {
    try {
      const detail = JSON.stringify({ id, payload });
      this.hostController.runJavaScript(
        `window.dispatchEvent(new CustomEvent('host-webview-child-message', { detail: ${detail} }));`,
      );
    } catch {}
  }
}
