import { webview } from '@kit.ArkWeb';
import { LocalBackendProxy } from '../local/LocalBackendProxy';
import { MultiWebViewBridge, MultiWvInstanceState } from '../local/MultiWebViewBridge';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private proxy: LocalBackendProxy = new LocalBackendProxy(this.controller);
  @State private extraWebViews: MultiWvInstanceState[] = [];
  private multiWv: MultiWebViewBridge = new MultiWebViewBridge(this.controller, (items) => {
    this.extraWebViews = items;
  });

  build() {
    Stack() {
      Web({ src: $rawfile('web/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(true)
        .javaScriptProxy({
          object: this.proxy,
          name: 'PureLukerHarmonyProxy',
          methodList: ['forward'],
          controller: this.controller,
        })
        .javaScriptProxy({
          object: this.multiWv,
          name: 'PureLukerHarmonyMultiWebView',
          methodList: ['open', 'show', 'hide', 'close', 'injectScript', 'postMessage'],
          controller: this.controller,
        })
        .width('100%')
        .height('100%')
        .backgroundColor('#1A1A1E')

      ForEach(this.extraWebViews, (item: MultiWvInstanceState) => {
        Web({ src: item.url, controller: item.controller })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .databaseAccess(true)
          .visibility(item.visible ? Visibility.Visible : Visibility.None)
          .width('100%')
          .height('100%')
      }, (item: MultiWvInstanceState) => item.id)
    }
    .width('100%')
    .height('100%')
  }
}
