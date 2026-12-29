import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
  private var window: NSWindow!
  private let webController = WebViewController()
  private let server = ServerProcess()

  func applicationDidFinishLaunching(_ notification: Notification) {
    buildMainMenu()

    let frame = NSRect(x: 0, y: 0, width: 1320, height: 860)
    window = NSWindow(
      contentRect: frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Device Center"
    window.minSize = NSSize(width: 960, height: 640)
    window.center()
    window.setFrameAutosaveName("DeviceCenterMainWindow")
    window.delegate = self
    window.contentViewController = webController
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    webController.showLoadingPage()
    startLocalServer()
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      window.makeKeyAndOrderFront(nil)
    }
    return true
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    true
  }

  func applicationWillTerminate(_ notification: Notification) {
    server.stop()
  }

  @objc private func reloadPage(_ sender: Any?) {
    webController.webView.reload()
  }

  @objc private func restartServer(_ sender: Any?) {
    webController.showLoadingPage()
    startLocalServer()
  }

  @objc private func openInBrowser(_ sender: Any?) {
    NSWorkspace.shared.open(server.baseURL)
  }

  @objc private func openDataFolder(_ sender: Any?) {
    if let appSupport = FileManager.default
      .urls(for: .applicationSupportDirectory, in: .userDomainMask)
      .first?
      .appendingPathComponent("Device Center", isDirectory: true) {
      try? FileManager.default.createDirectory(at: appSupport, withIntermediateDirectories: true)
      NSWorkspace.shared.open(appSupport)
    }
  }

  private func startLocalServer() {
    server.start { [weak self] result in
      guard let self = self else { return }
      switch result {
      case .success(let url):
        self.webController.load(serverURL: url)
      case .failure(let error):
        self.webController.showErrorPage(message: error.localizedDescription)
      }
    }
  }

  /// Registers standard macOS Edit/View/Window menus so Cmd+C/V/X/A/Z and Cmd+R
  /// work natively inside WKWebView.
  private func buildMainMenu() {
    let mainMenu = NSMenu()

    let appItem = NSMenuItem()
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "关于 Device Center", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "打开数据目录", action: #selector(openDataFolder(_:)), keyEquivalent: "")
    appMenu.addItem(withTitle: "重启本地服务", action: #selector(restartServer(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "隐藏 Device Center", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "显示全部", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "退出 Device Center", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = appMenu
    mainMenu.addItem(appItem)

    let editItem = NSMenuItem()
    let editMenu = NSMenu(title: "编辑")
    editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = editMenu
    mainMenu.addItem(editItem)

    let viewItem = NSMenuItem()
    let viewMenu = NSMenu(title: "显示")
    viewMenu.addItem(withTitle: "重新加载界面", action: #selector(reloadPage(_:)), keyEquivalent: "r")
    viewMenu.addItem(withTitle: "在浏览器中打开", action: #selector(openInBrowser(_:)), keyEquivalent: "o")
    viewItem.submenu = viewMenu
    mainMenu.addItem(viewItem)

    let windowItem = NSMenuItem()
    let windowMenu = NSMenu(title: "窗口")
    windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowItem.submenu = windowMenu
    mainMenu.addItem(windowItem)

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = windowMenu
  }
}
