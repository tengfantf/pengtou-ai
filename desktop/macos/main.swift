import AppKit
import UniformTypeIdentifiers
import WebKit

@MainActor
final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
  private let local = LocalBridge()
  private var window: NSWindow!
  private var browser: WKWebView!
  private var tray: NSStatusItem?
  private let localTest = CommandLine.arguments.contains("--local-test")
  private let previewTest = CommandLine.arguments.contains("--smoke-test")
  private let page = Bundle.main.url(forResource: "index", withExtension: "html")!

  func applicationDidFinishLaunching(_ notification: Notification) {
    let config = WKWebViewConfiguration()
    config.preferences.inactiveSchedulingPolicy = .throttle
    if previewTest || localTest { config.websiteDataStore = .nonPersistent() }
    if !previewTest {
      config.userContentController.addScriptMessageHandler(
        local, contentWorld: .page, name: "pengtouLocal")
      if !localTest { local.start() }
    }
    browser = WKWebView(frame: .zero, configuration: config)
    browser.uiDelegate = self
    browser.navigationDelegate = self
    let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
    window = NSWindow(
      contentRect: NSMakeRect(0, 0, min(1320, frame.width * 0.93), min(880, frame.height - 80)),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.title = "碰头 AI · 工作台"
    window.contentMinSize = NSSize(width: 720, height: 520)
    window.isReleasedWhenClosed = false
    window.contentView = browser
    window.center()
    if !previewTest && !localTest {
      local.onChat = { [weak self] in
        self?.browser.evaluateJavaScript("window.dispatchEvent(new Event('pengtou-chat'));void 0")
      }
      local.onTask = { [weak self] handle in
        guard let self else { return }
        self.show()
        self.browser.callAsyncJavaScript(
          "window.dispatchEvent(new CustomEvent('pengtou-task', {detail: handle}))",
          arguments: ["handle":handle], in:nil, in:.page, completionHandler:nil)
      }
      local.onMatch = { [weak self] route in
        guard let self else { return }
        self.show()
        self.browser.callAsyncJavaScript(
          "window.dispatchEvent(new CustomEvent('pengtou-match', {detail: route}))",
          arguments: ["route":route], in:nil, in:.page, completionHandler:nil)
      }
      window.setFrameAutosaveName("PengtouDesktop")
      configureMenus()
      show()
    }
    browser.loadFileURL(page, allowingReadAccessTo: page)
    if previewTest || localTest {
      DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
        print("Timeout")
        exit(2)
      }
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard action.targetFrame?.isMainFrame == true, let url = action.request.url,
      url.isFileURL, url.standardizedFileURL.path == page.standardizedFileURL.path
    else {
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    guard frame.isMainFrame else {
      completionHandler(nil)
      return
    }
    // WKOpenPanelParameters does not expose the input's accept attribute.
    webView.evaluateJavaScript("""
      (() => {
        const file = document.querySelector('.imFileInput[data-choosing]');
        if (file) { delete file.dataset.choosing; return 'chat-file'; }
        return document.querySelector('dialog[open] input[type=file]')?.accept;
      })()
      """) {
      result, _ in
      let accept = result as? String ?? ""
      let icon = accept.contains(".png")
      let types = accept.split(separator: ",").compactMap { ext in
        ext.hasPrefix(".") ? UTType(filenameExtension: String(ext.dropFirst())) : nil
      }
      let panel = NSOpenPanel()
      panel.allowedContentTypes = types.isEmpty ? [.plainText, .json, .text] : types
      panel.canChooseDirectories = false
      panel.allowsMultipleSelection = !icon && parameters.allowsMultipleSelection
      if accept == "chat-file" {
        panel.allowedContentTypes = [.data]
        panel.message = "请选择图片、视频或文件，最大 32 MiB。"
      } else if panel.allowsMultipleSelection {
        panel.message = "可选择一个或多个文件，每个文件最多 32 KB。"
      } else {
        panel.message = icon ? "请选择不超过 10 KB 的 PNG 图标。" : "请选择不超过 32 KB 的文本文件。"
      }
      panel.beginSheetModal(for: self.window) { result in
        completionHandler(result == .OK ? panel.urls : nil)
      }
    }
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    show()
    return true
  }
  @objc func show() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  @objc func connect() {
    show()
    browser.evaluateJavaScript("window.dispatchEvent(new Event('pengtou-connect'));void 0")
  }
  @objc func settings() {
    show()
    browser.evaluateJavaScript("window.dispatchEvent(new Event('pengtou-settings'));void 0")
  }
  @objc func checkUpdates() {
    show()
    browser.evaluateJavaScript("window.dispatchEvent(new Event('pengtou-update'));void 0")
  }
  @objc func inspectTools() {
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    let bins = [
      "/opt/homebrew/bin", "/usr/local/bin", home + "/.local/bin", home + "/.npm-global/bin",
      home + "/.bun/bin", home + "/.local/share/pengtou/codebuddy",
    ]
    let apps = ["/Applications", home + "/Applications"]
    let tools = [
      ("Codex", "codex", "Codex.app"), ("Claude Code", "claude", ""),
      ("WorkBuddy Code", "codebuddy", ""), ("WorkBuddy", "workbuddy", "WorkBuddy.app"),
      ("Cursor", "cursor", "Cursor.app"),
    ]
    let results = tools.map { name, command, bundle -> String in
      let cli =
        (command == "codex"
          && FileManager.default.isExecutableFile(
            atPath:
              "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
          )) || bins.contains { FileManager.default.isExecutableFile(atPath: $0 + "/" + command) }
      let app =
        !bundle.isEmpty
        && apps.contains { FileManager.default.fileExists(atPath: $0 + "/" + bundle) }
      let status = [cli ? "命令行工具" : nil, app ? "桌面应用" : nil].compactMap { $0 }
      return name + "    " + (status.isEmpty ? "常用位置未发现" : "找到" + status.joined(separator: "、"))
    }
    show()
    let alert = NSAlert()
    alert.messageText = "本机工具检查"
    alert.informativeText =
      results.joined(separator: "\n") + "\n\n仅检查常用安装位置，不启动工具、不读取对话。自定义安装路径可能漏检。版本兼容性和同步授权需另行确认。"
    alert.addButton(withTitle: "完成")
    alert.addButton(withTitle: "查看本机来源")
    alert.beginSheetModal(for: window) { [weak self] response in
      if response == .alertSecondButtonReturn { self?.connect() }
    }
  }

  private var english=false
  private func configureMenus() {
    if let old = tray { NSStatusBar.system.removeStatusItem(old) }
    func t(_ cn:String,_ en:String)->String { english ? en : cn }
    window.title=t("碰头 AI · 工作台","Pengtou AI · Workspace")
    let main = NSMenu()
    NSApp.mainMenu = main
    func group(_ title: String) -> NSMenu {
      let menu = NSMenu(title: title)
      main.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = menu
      return menu
    }
    let app = group(t("碰头 AI","Pengtou AI"))
    app.addItem(
      withTitle: t("关于碰头 AI","About Pengtou AI"), action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
      keyEquivalent: "")
    app.addItem(withTitle: t("设置…","Settings…"), action: #selector(settings), keyEquivalent: ",").target = self
    app.addItem(withTitle: t("检查更新…","Check for Updates…"), action: #selector(checkUpdates), keyEquivalent: "").target = self
    app.addItem(.separator())
    app.addItem(withTitle: t("隐藏碰头 AI","Hide Pengtou AI"), action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(
      withTitle: t("退出碰头 AI","Quit Pengtou AI"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let edit = group(t("编辑","Edit"))
    for (title, action, key) in [
      (t("撤销","Undo"), "undo:", "z"), (t("重做","Redo"), "redo:", "Z"), (t("剪切","Cut"), "cut:", "x"), (t("复制","Copy"), "copy:", "c"),
      (t("粘贴","Paste"), "paste:", "v"), (t("全选","Select All"), "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
    }
    func commands(_ menu: NSMenu, keys: Bool) {
      menu.addItem(withTitle: t("显示碰头 AI","Show Pengtou AI"), action: #selector(show), keyEquivalent: keys ? "1" : "")
        .target = self
      menu.addItem(withTitle: t("记忆来源","Memory Sources"), action: #selector(connect), keyEquivalent: keys ? "2" : "")
        .target = self
      menu.addItem(
        withTitle: t("检查本机工具…","Check Local Tools…"), action: #selector(inspectTools), keyEquivalent: keys ? "3" : ""
      ).target = self
    }
    commands(group(t("工作台","Workspace")), keys: true)
    let windows = group(t("窗口","Window"))
    windows.addItem(
      withTitle: t("最小化","Minimize"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(
      withTitle: t("关闭窗口","Close Window"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    NSApp.windowsMenu = windows
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let url = Bundle.main.url(forResource: "MenuTemplate", withExtension: "svg"),
       let mark = NSImage(contentsOf: url) {
      mark.size = NSSize(width: 24, height: 16)
      mark.isTemplate = true
      mark.accessibilityDescription = t("碰头 AI","Pengtou AI")
      status.button?.image = mark
    } else {
      status.button?.image = NSApp.applicationIconImage
    }
    status.button?.toolTip = t("碰头 AI · 工作台","Pengtou AI · Workspace")
    let quick = NSMenu()
    quick.addItem(withTitle: t("碰头 AI · 工作台","Pengtou AI · Workspace"), action: nil, keyEquivalent: "")
    quick.addItem(.separator())
    commands(quick, keys: false)
    quick.addItem(withTitle: t("检查更新…","Check for Updates…"), action: #selector(checkUpdates), keyEquivalent: "").target = self
    quick.addItem(.separator())
    quick.addItem(
      withTitle: t("退出碰头 AI","Quit Pengtou AI"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    status.menu = quick
    tray = status
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if !localTest && !previewTest {
      webView.evaluateJavaScript("document.documentElement.lang") { [weak self] result,_ in
        guard let self else {return}
        self.english = result as? String == "en-US"
        self.configureMenus()
      }
    }
    if localTest {
      let checks = [
        "!!document.querySelector('.ptLoginPage input[type=password]') && !document.querySelector('.ltNav')",
        "!document.querySelector('.ptLoginPage .ptTrial') && document.querySelectorAll('.ptLoginActions button').length === 3",
        "document.querySelector('.ptLoginActions button').click(); true",
        "!!document.querySelector('.acForm .acKey') && document.querySelector('.acForm button.primary').disabled",
        "document.querySelector('.acForm .ltLink').click(); true",
        "!!document.querySelector('#ptKey') && !document.querySelector('.ltNav')",
      ]
      func step(_ i: Int, tries: Int) {
        if i == checks.count {
          print("PASS: native account bridge, login gate and registration")
          exit(0)
        }
        webView.evaluateJavaScript(checks[i]) { v, e in
          let ok = v as? Bool == true
          if !ok && tries == 0 {
            print("Local UI failure", i, e?.localizedDescription ?? "")
            exit(2)
          }
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
            step(ok ? i + 1 : i, tries: ok ? 12 : tries - 1)
          }
        }
      }
      step(0, tries: 12)
      return
    }
    if !previewTest { return }
    let steps = [
      "window.hit=(selector)=>{const b=document.querySelector(selector); if(!b||b.disabled)return false;b.click();return true};true",
      "!!document.querySelector('.wtop')",
      "window.dispatchEvent(new Event('pengtou-connect'))",
      "document.querySelectorAll('.pathfilters button').length===3 && !!document.querySelector('.toolsgrid')",
      "document.querySelector('.selectedtools button').click();true",
      "document.querySelectorAll('.pickedtools span').length===3",
      "document.querySelector('.cxFoot .primary').click();true",
      "document.querySelector('.cxHeader strong').textContent==='Codex' && document.querySelectorAll('.cxRail button').length===3",
      "hit('.cxPanel .primary')",
      "hit('.cxPanel .cxCheck input')",
      "hit('.cxPanel .primary')",
      "document.querySelector('.cxHeader strong').textContent==='DeepSeek' && hit('.cxDrop')",
      "hit('.cxPanel .primary')",
      "document.querySelector('.cxHeader strong').textContent==='飞书' && hit('.cxPanel .primary')",
      "hit('.cxPanel .cxBox input')",
      "hit('.cxPanel .primary')",
      "hit('.cxFoot .primary')",
      "document.querySelectorAll('.cxPreview input:checked').length===6 && JSON.parse(localStorage.getItem('pengtou-welcome-v2')).flow.connections.length===3",
    ]
    func run(_ i: Int) {
      if i == steps.count {
        print(
          "PASS: WKWebView, navigation, automatic sync, manual import, document sync, six memories and local storage"
        )
        exit(0)
      }
      webView.evaluateJavaScript(steps[i]) { value, error in
        guard value as? Bool == true else {
          print("Failed check", i, error?.localizedDescription ?? "")
          exit(1)
        }
        DispatchQueue.main.asyncAfter(
          deadline: .now() + (steps[i] == "hit('.cxPanel .primary')" ? 1.25 : 0.20)
        ) { run(i + 1) }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { run(0) }
  }
}

@main struct Main {
  @MainActor static func main() {
    let app = NSApplication.shared
    let owner = Desktop()
    app.delegate = owner
    app.setActivationPolicy(
      (CommandLine.arguments.contains("--smoke-test")
        || CommandLine.arguments.contains("--local-test")) ? .accessory : .regular)
    withExtendedLifetime(owner) { app.run() }
  }
}
