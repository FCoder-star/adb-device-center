import AppKit
import WebKit

/// Hosts the Device Center web UI inside WKWebView with complete native macOS
/// bridges for alert/confirm/prompt dialogs, file pickers, blob & HTTP downloads,
/// NSPasteboard clipboard writes, and external link delegation.
final class WebViewController: NSViewController, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  private(set) var webView: WKWebView!
  private var allowedHost: String?
  private var allowedPort: Int?

  override func loadView() {
    let config = WKWebViewConfiguration()
    let userContent = WKUserContentController()
    userContent.add(self, name: "deviceCenterCopy")
    userContent.add(self, name: "deviceCenterDownload")
    config.userContentController = userContent
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    config.defaultWebpagePreferences.allowsContentJavaScript = true

    let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 840), configuration: config)
    wv.uiDelegate = self
    wv.navigationDelegate = self
    wv.allowsBackForwardNavigationGestures = false
    wv.setValue(false, forKey: "drawsBackground")
    self.webView = wv
    self.view = wv
  }

  func load(serverURL: URL) {
    allowedHost = serverURL.host
    allowedPort = serverURL.port
    let request = URLRequest(url: serverURL, cachePolicy: .reloadIgnoringLocalCacheData)
    webView.load(request)
  }

  func showLoadingPage() {
    let html = """
    <!doctype html>
    <html lang="zh-CN"><head><meta charset="utf-8"><style>
      body { margin: 0; height: 100vh; display: grid; place-items: center; background: #0c121e; color: #dbe4ef; font: 14px -apple-system, BlinkMacSystemFont, sans-serif; }
      .box { text-align: center; padding: 28px 36px; border: 1px solid #263247; border-radius: 14px; background: #101827; }
      .title { font-size: 16px; font-weight: 600; margin-bottom: 8px; }
      .sub { color: #8b9aaf; font-size: 12px; }
    </style></head><body><div class="box"><div class="title">正在启动 Device Center…</div><div class="sub">正在初始化本地服务，请稍候</div></div></body></html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

  func showErrorPage(message: String) {
    let escaped = message
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let html = """
    <!doctype html>
    <html lang="zh-CN"><head><meta charset="utf-8"><style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0c121e; color: #dbe4ef; font: 14px -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px; box-sizing: border-box; }
      .box { max-width: 680px; width: 100%; padding: 24px 28px; border: 1px solid #4c232a; border-radius: 14px; background: #141925; }
      h1 { font-size: 16px; margin: 0 0 12px; color: #ff8e9e; }
      pre { white-space: pre-wrap; word-break: break-word; background: #0b1019; padding: 12px; border-radius: 8px; color: #b8c4d4; font-size: 12px; max-height: 360px; overflow: auto; }
    </style></head><body><div class="box"><h1>本地服务启动失败</h1><pre>\(escaped)</pre></div></body></html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

  // MARK: - WKScriptMessageHandler

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if message.name == "deviceCenterCopy" {
      guard let body = message.body as? [String: Any], let text = body["text"] as? String else { return }
      let pasteboard = NSPasteboard.general
      pasteboard.clearContents()
      pasteboard.setString(text, forType: .string)
      return
    }

    if message.name == "deviceCenterDownload" {
      guard let body = message.body as? [String: Any],
            let filename = body["filename"] as? String,
            let base64 = body["dataBase64"] as? String,
            let data = Data(base64Encoded: base64) else {
        return
      }
      presentSavePanel(suggestedName: sanitizeFilename(filename)) { url in
        guard let url = url else { return }
        do {
          try data.write(to: url, options: .atomic)
        } catch {
          self.presentAlert(title: "保存文件失败", message: error.localizedDescription)
        }
      }
    }
  }

  // MARK: - WKUIDelegate

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "提示"
    alert.informativeText = message
    alert.addButton(withTitle: "好")
    if let window = view.window {
      alert.beginSheetModal(for: window) { _ in completionHandler() }
    } else {
      alert.runModal()
      completionHandler()
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "请确认操作"
    alert.informativeText = message
    alert.alertStyle = .warning
    alert.addButton(withTitle: "确认")
    alert.addButton(withTitle: "取消")
    if let window = view.window {
      alert.beginSheetModal(for: window) { response in
        completionHandler(response == .alertFirstButtonReturn)
      }
    } else {
      completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = prompt
    alert.addButton(withTitle: "确定")
    alert.addButton(withTitle: "取消")

    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
    field.stringValue = defaultText ?? ""
    alert.accessoryView = field
    alert.window.initialFirstResponder = field

    if let window = view.window {
      alert.beginSheetModal(for: window) { response in
        completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
      }
    } else {
      completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    if let window = view.window {
      panel.beginSheetModal(for: window) { response in
        completionHandler(response == .OK ? panel.urls : nil)
      }
    } else {
      completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  // MARK: - WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if navigationAction.shouldPerformDownload {
      decisionHandler(.download)
      return
    }
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
      decisionHandler(.allow)
      return
    }
    if isLocalServerURL(url) {
      decisionHandler(.allow)
      return
    }
    NSWorkspace.shared.open(url)
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    if let http = navigationResponse.response as? HTTPURLResponse,
       let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
       disposition.lowercased().contains("attachment") {
      decisionHandler(.download)
      return
    }
    if !navigationResponse.canShowMIMEType {
      decisionHandler(.download)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  // MARK: - WKDownloadDelegate

  func download(
    _ download: WKDownload,
    decideDestinationUsing response: URLResponse,
    suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    presentSavePanel(suggestedName: sanitizeFilename(suggestedFilename)) { url in
      completionHandler(url)
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    presentAlert(title: "下载失败", message: error.localizedDescription)
  }

  // MARK: - Helpers

  private func isLocalServerURL(_ url: URL) -> Bool {
    guard url.scheme == "http" else { return false }
    guard let host = url.host, host == "127.0.0.1" || host == "localhost" else { return false }
    if let expectedPort = allowedPort, let actualPort = url.port {
      return actualPort == expectedPort
    }
    return allowedHost == nil || host == allowedHost
  }

  private func sanitizeFilename(_ name: String) -> String {
    let base = (name as NSString).lastPathComponent
    let cleaned = base.replacingOccurrences(of: ":", with: "-")
    return cleaned.isEmpty ? "download.bin" : cleaned
  }

  private func presentSavePanel(suggestedName: String, completion: @escaping (URL?) -> Void) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedName
    panel.canCreateDirectories = true
    if let window = view.window {
      panel.beginSheetModal(for: window) { response in
        completion(response == .OK ? panel.url : nil)
      }
    } else {
      completion(panel.runModal() == .OK ? panel.url : nil)
    }
  }

  private func presentAlert(title: String, message: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = message
    alert.alertStyle = .warning
    alert.addButton(withTitle: "好")
    if let window = view.window {
      alert.beginSheetModal(for: window, completionHandler: nil)
    } else {
      alert.runModal()
    }
  }
}
