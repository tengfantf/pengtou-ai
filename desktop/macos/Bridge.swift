import AppKit
import WebKit

private final class MatchButton: NSButton {
  var route: [String:Any] = [:]
  override func resetCursorRects() { addCursorRect(bounds, cursor:.pointingHand) }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// Only the bundled local document can invoke these bounded commands.
// Team networking is confined to the dedicated LAN worker.
final class LocalBridge: NSObject, WKScriptMessageHandlerWithReply {
  private let team = WorkerBridge(.team)
  var onChat: (() -> Void)? {
    didSet { team.onChat = onChat }
  }
  private let pages = WorkerBridge(.resourcePages)
  // The native panel does not take focus or edit the Codex transcript.
  private var liveTimer: Timer?
  private var liveBusy = false
  private var livePanel: NSPanel?
  private var taskPanel: NSPanel?
  var onTask: ((String) -> Void)?

  @objc private func openTask(_ sender: MatchButton) {
    guard let panel = taskPanel, panel === sender.window, panel.isVisible,
          let handle = sender.route["handle"] as? String else { return }
    panel.orderOut(nil)
    onTask?(handle)
  }

  // The desktop gets no conversation identifier, task text or operation details.
  private func presentTask(_ req: [String:Any]) {
    let labels = [
      "question":("分身需要你补充信息","Your twin has a question"),
      "review":("分身有操作需要确认","An action needs your approval"),
      "attention":("请核对分身任务","Check your twin’s task"),
      "complete":("分身任务已完成","Your twin finished a task")
    ]
    guard let handle = req["handle"] as? String, UUID(uuidString:handle) != nil,
          let kind = req["kind"] as? String, let label = labels[kind],
          let frame = NSScreen.main?.visibleFrame else { return }
    let english = req["english"] as? Bool == true
    let title = english ? "Pengtou AI  ·  " + label.1 : "碰头 AI  ·  " + label.0
    let width = min(CGFloat(358), frame.width - 32)
    let panel = NSPanel(contentRect:NSRect(x:frame.maxX-width-18,y:frame.maxY-100,width:width,height:80),
      styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    panel.isReleasedWhenClosed = false
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.hidesOnDeactivate = false
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.transient]
    let view = NSView(frame:NSRect(x:0,y:0,width:width,height:80))
    view.wantsLayer = true
    view.layer?.cornerRadius = 14
    view.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    let text = NSTextField(labelWithString:title)
    text.font = .systemFont(ofSize:14,weight:.semibold)
    text.frame = NSRect(x:18,y:42,width:width-54,height:22)
    let link = NSTextField(labelWithString:english ? "View task →" : "查看任务 →")
    link.textColor = .systemTeal
    link.frame = NSRect(x:18,y:13,width:width-36,height:21)
    let hit = MatchButton(frame:view.bounds)
    hit.route = ["handle":handle]
    hit.isTransparent = true
    hit.setAccessibilityLabel(title + " " + link.stringValue)
    hit.target = self
    hit.action = #selector(openTask(_:))
    let close = NSButton(title:"×",target:panel,action:#selector(NSWindow.orderOut(_:)))
    close.isBordered = false
    close.setAccessibilityLabel(english ? "Dismiss" : "关闭提醒")
    close.frame = NSRect(x:width-34,y:42,width:26,height:26)
    for item in [text,link,hit,close] as [NSView] { view.addSubview(item) }
    panel.contentView = view
    taskPanel?.orderOut(nil)
    taskPanel = panel
    panel.orderFrontRegardless()
    DispatchQueue.main.asyncAfter(deadline:.now()+10) { [weak panel] in panel?.orderOut(nil) }
  }


  private func checkLive() {
    guard !liveBusy else { return }
    liveBusy = true
    team.request(["action":"liveNotice"]) { [weak self] value, _ in
      guard let self else { return }
      self.liveBusy = false
      let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
      guard ["com.openai.chat","com.openai.codex","com.openai.Codex",Bundle.main.bundleIdentifier ?? "local.pengtou.desktop.preview"].contains(front),
        let data = value as? [String:Any] else { return }
      self.presentMatch(data)
    }
  }

  var onMatch: (([String:Any]) -> Void)?

  @objc private func openLive(_ sender: MatchButton) {
    guard let panel = livePanel, panel === sender.window, panel.isVisible else { return }
    panel.orderOut(nil)
    onMatch?(sender.route)
  }

  func presentMatch(_ data: [String:Any]) {
    guard let hint = data["hint"] as? String, hint.count <= 360,
      let id = data["cardId"] as? String, id.range(of:"^[a-f0-9]{32}$", options:.regularExpression) != nil,
      hint.hasPrefix("碰头 AI · 企业经验 #" + id.prefix(8)),
      let space = data["space"] as? String, !space.isEmpty,
      let tags = data["matchedTags"] as? [String], !tags.isEmpty, tags.count <= 8,
      let screen = NSScreen.main else { return }
    let frame = screen.visibleFrame
    let width = min(CGFloat(408), frame.width - 32)
    let panel = NSPanel(contentRect: NSRect(x:frame.maxX-width-18,y:frame.maxY-225,width:width,height:209),
      styleMask:[.borderless,.nonactivatingPanel], backing:.buffered, defer:false)
    panel.isReleasedWhenClosed = false
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = true
    panel.hidesOnDeactivate = false
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
    let view = NSView(frame:NSRect(x:0,y:0,width:width,height:209))
    view.wantsLayer = true
    view.layer?.cornerRadius = 15
    view.layer?.backgroundColor = NSColor(srgbRed:0.95,green:0.99,blue:0.98,alpha:1).cgColor
    view.appearance = NSAppearance(named:.aqua)
    let title = NSTextField(labelWithString: data["source"] as? String == "desktop" ? "碰头 AI    ·    当前对话自动匹配" : "碰头 AI    ·    Codex 钩子匹配")
    title.font = .systemFont(ofSize:14,weight:.semibold)
    title.textColor = NSColor(srgbRed:0.03,green:0.42,blue:0.36,alpha:1)
    title.frame = NSRect(x:17,y:171,width:width-60,height:22)
    let content = NSTextField(wrappingLabelWithString:String(hint.dropFirst("碰头 AI · ".count)))
    content.frame = NSRect(x:17,y:36,width:width-34,height:125)
    content.font = .systemFont(ofSize:14)
    content.textColor = NSColor(srgbRed:0.12,green:0.21,blue:0.27,alpha:1)
    let close = NSButton(title:"×",target:panel,action:#selector(NSWindow.orderOut(_:)))
    close.isBordered = false
    close.font = .systemFont(ofSize:20)
    close.frame = NSRect(x:width-42,y:168,width:30,height:30)
    let label = NSTextField(labelWithString:"在待办中查看 →")
    label.font = .systemFont(ofSize:13,weight:.semibold)
    label.textColor = title.textColor
    label.frame = NSRect(x:17,y:11,width:width-34,height:20)
    let hit = MatchButton(frame:view.bounds)
    hit.route = ["space":space,"cardId":id,"matchedTags":tags]
    hit.isTransparent = true
    hit.setAccessibilityLabel("在待办中查看匹配经验")
    hit.target = self
    hit.action = #selector(openLive(_:))
    close.setAccessibilityLabel("关闭提醒")
    for item in [title,content,label,hit,close] as [NSView] { view.addSubview(item) }
    panel.contentView = view
    self.livePanel?.orderOut(nil)
    self.livePanel = panel
    panel.orderFrontRegardless()
    DispatchQueue.main.asyncAfter(deadline:.now()+18) { [weak panel] in panel?.orderOut(nil) }
  }
  private var timer: Timer?
  private var running = false
  private var pending = false
  private var upgrading = false

  private let allowed = [
    "browserPair", "skillTask", "plugin", "experience", "connectSource", "disconnectSource", "codexIdentity", "codexPreview", "status", "sync", "select", "pause", "list", "ask", "portrait", "hide", "clear", "configure",
    "twin", "imDraft", "imPreview", "imExtract", "imInterpret", "probe", "catalog", "preview", "relay", "teamSummary",
  ]
  func start() {
    liveTimer = Timer.scheduledTimer(withTimeInterval:1.25,repeats:true) { [weak self] _ in self?.checkLive() }
    team.request(["action":"notice"]) { _,_ in }
    tick()
    timer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
      self?.tick()
    }
  }
  func tick() {
    if running {
      pending = true
      return
    }
    running = true
    run(["op": "tick"]) { [weak self] _, _ in
      guard let self else { return }
      self.running = false
      if self.pending {
        self.pending = false
        self.tick()
      }
    }
  }

  private func run(_ request: [String: Any], module: String = "local", completion: @escaping (Any?, String?) -> Void) {


    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let task = worker(module)
        let input = Pipe()
        let output = Pipe()
        task.standardInput = input
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        let data = try JSONSerialization.data(withJSONObject: request)
        try task.run()
        try input.fileHandleForWriting.write(contentsOf: data)
        try input.fileHandleForWriting.close()
        let result = output.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        let response = try JSONSerialization.jsonObject(with: result) as? [String: Any]
        DispatchQueue.main.async {
          if let message = response?["driverError"] as? String {
            completion(nil, message)
          } else if response == nil || response?["error"] != nil {
            completion(nil, "未完成本地操作，请检查目录权限和所选项目。")
          } else {
            completion(response, nil)
          }
        }
      } catch {
        DispatchQueue.main.async { completion(nil, "无法启动本地读取器，请检查 Mac 命令行工具。") }
      }
    }
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard message.frameInfo.isMainFrame,
      message.frameInfo.request.url?.standardizedFileURL.path
        == Bundle.main.url(forResource: "index", withExtension: "html")?.path,
      var req = message.body as? [String: Any], let op = req["op"] as? String
    else {
      replyHandler(nil, "来源无效")
      return
    }
    if op == "saveAttachment", let window = message.webView?.window {
      guard let name = req["name"] as? String, !name.isEmpty, name.utf16.count <= 200,
            !name.contains("/"), !name.contains(":"), !name.contains("\\"),
            let encoded = req["data"] as? String, encoded.utf8.count <= 44739244,
            let bytes = Data(base64Encoded: encoded), !bytes.isEmpty, bytes.count <= 33554432 else {
        replyHandler(nil, "附件格式无效。")
        return
      }
      let panel = NSSavePanel()
      panel.nameFieldStringValue = name
      panel.isExtensionHidden = false
      panel.beginSheetModal(for: window) { result in
        guard result == .OK, let url = panel.url else {
          replyHandler(["saved":false],nil)
          return
        }
        do {
          try bytes.write(to: url, options: .atomic)
          replyHandler(["saved":true],nil)
        } catch { replyHandler(nil,"附件保存失败，请检查目标目录权限。") }
      }
      return
    }
    if op == "taskNotice" {
      presentTask(req)
      replyHandler(["ok":true],nil)
      return
    }
    if op == "skillFolder", let window = message.webView?.window {
      let picker = NSOpenPanel()
      picker.canChooseDirectories = true
      picker.canChooseFiles = false
      picker.allowsMultipleSelection = false
      picker.message = "选择本次技能使用的工作目录。执行前还需确认权限。"
      picker.beginSheetModal(for: window) { response in
        guard response == .OK, let url = picker.url else {
          replyHandler(nil, nil)
          return
        }
        replyHandler(["path":url.resolvingSymlinksInPath().path],nil)
      }
      return
    }
    if op == "choose", let tool = req["tool"] as? String, let window = message.webView?.window {
      let folder = tool == "Codex" ? "sessions" : (tool == "Claude Code" ? "projects" : "")
      let picker = NSOpenPanel()
      picker.canChooseDirectories = true
      picker.canChooseFiles = false
      picker.showsHiddenFiles = true
      picker.message = folder.isEmpty ? tool + " · 选择来源目录 / Select source folder" : "选择 " + tool + " 的 " + folder + " 文件夹。只会索引你勾选的项目。"
      picker.directoryURL = FileManager.default.homeDirectoryForCurrentUser
      picker.beginSheetModal(for: window) { response in
        guard response == .OK, let url = picker.url else {
          replyHandler(nil, nil)
          return
        }
        guard folder.isEmpty || url.lastPathComponent == folder else {
          replyHandler(nil, "请选择名为 " + folder + " 的目录")
          return
        }
        req = ["op": "root", "path": url.path, "tool": tool, "shared": req["shared"] ?? false, "space": req["space"] ?? ""]
        self.run(req, completion: replyHandler)
      }
      return
    }
    if ["updateInfo", "updateCheck", "updateInstall"].contains(op) {
      if upgrading { replyHandler(nil, "正在更新，请稍候。"); return }
      let install = op == "updateInstall"
      if install { upgrading = true }
      run(req, module: "update") { [weak self] value, error in
        replyHandler(value, error)
        guard install else { return }
        if (value as? [String:Any])?["restart"] as? Bool == true {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { NSApp.terminate(nil) }
        } else { self?.upgrading = false }
      }
      return
    }
    if op == "team" {
      team.request(req) { value, error in
        if req["action"] as? String == "notice", let data = value as? [String:Any],
          let count = data["count"] as? Int {
          NSApp.dockTile.badgeLabel = count > 0 ? String(count) : nil
        }
        replyHandler(value, error)
        if error == nil && req["action"] as? String == "learnOn" { self.tick() }
      }
      return
    }
    if op == "copyAccount", let text = req["text"] as? String,
        text.range(of:"^(?:(?:ORG1|PTC)-[0-9a-f]{64}|[A-Za-z0-9_-]{8})$",options:.regularExpression) != nil {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType:.string)
      replyHandler(["ok":true],nil)
      return
    }
    if op == "copyInvite" {
      team.request(["action":"state","space": req["space"] ?? ""]) { value, error in
        guard let data = value as? [String:Any], let code = data["code"] as? String else {
          replyHandler(nil, error ?? "邀请已失效")
          return
        }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(code, forType: .string)
        replyHandler(["ok":true],nil)
      }
      return
    }
    // The renderer supplies only scoped IDs. Chat bodies come exclusively from
    // the native reader after checking the active space and source policy.
    req.removeValue(forKey:"doubaoHistory")
    let picks = req.removeValue(forKey:"doubaoIDs") as? [String] ?? []
    if op == "doubaoList" || (op == "select" && !picks.isEmpty) {
      let listing = op == "doubaoList"
      guard listing || Set(picks).isSubset(of:Set(req["ids"] as? [String] ?? [])) else {
        replyHandler(nil,"请重新选择要导入的豆包工作对话。")
        return
      }
      let request = req
      run(["op":"doubaoCheck","shared":req["shared"] ?? false,"space":req["space"] ?? ""]) { [weak self] data, error in
        guard let account = data as? [String:Any], error == nil else {
          replyHandler(nil,error ?? "请重新核验豆包工作账号。")
          return
        }
        DispatchQueue.global(qos:.userInitiated).async {
          do {
            let result = try DoubaoReader(account).read(listing ? [] : picks)
            DispatchQueue.main.async {
              if listing { replyHandler(result,nil); return }
              var selection = request
              selection["doubaoHistory"] = result
              self?.run(selection) { value, error in
                replyHandler(value,error)
                if error == nil { self?.tick() }
              }
            }
          } catch {
            DispatchQueue.main.async { replyHandler(nil,error.localizedDescription) }
          }
        }
      }
      return
    }
    guard allowed.contains(op) else {
      replyHandler(nil, "操作不可用")
      return
    }
    if op == "status" ||
      (op == "list" && req["view"] as? String == "library" && req["twin"] == nil) ||
      (op == "experience" && req["action"] as? String == "list") {
      pages.request(req, replyHandler)
      return
    }
    run(req) { res, err in
      replyHandler(res, err)
      if err == nil && (["select", "sync", "hide", "pause"].contains(op) || (op == "twin" && ["merge","retry","add"].contains(req["action"] as? String ?? "")) || (op == "experience" && req["action"] as? String == "auto" && req["enabled"] as? Bool == true)) { self.tick() }
    }
  }
}
