import AppKit
import CryptoKit

/// Read only the history sidebar and selected conversations of the native Work window.
final class DoubaoReader {
  struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
  }
  private let root: AXUIElement
  private let owner: String
  private let name: String
  private let avatar: String
  private let changed = Failure("豆包工作窗口或账号已变化，请重新打开侧栏并核验账号。")
  private let missing = Failure("请打开豆包工作主窗口，展开历史对话侧栏，稍后重试。")
  private let prefix = "chrome://doubao-chat/chat/"
  private typealias Element = AXUIElement

  init(_ account: [String:Any]) throws {
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier:"com.bot.pc.doubao").first,
          let owner = account["owner"] as? String, let name = account["name"] as? String,
          let avatar = account["avatar"] as? String else { throw missing }
    guard AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary) else {
      throw Failure("请在系统设置 → 隐私与安全性 → 辅助功能中允许「碰头 AI」，然后重试。")
    }
    self.owner = owner
    self.name = name
    self.avatar = avatar
    root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 1)
  }

  private func attr<T>(_ e: Element, _ key: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(e, key as CFString, &value) == .success else { return nil }
    return value as? T
  }
  private func string(_ e: Element, _ key: String) -> String { attr(e,key) ?? "" }
  private func children(_ e: Element) -> [Element] { attr(e,"AXChildren") ?? [] }
  private func classes(_ e: Element) -> [String] { attr(e,"AXDOMClassList") ?? [] }
  private func url(_ e: Element) -> String { (attr(e,"AXURL") as URL?)?.absoluteString ?? "" }
  private func find(_ e: Element, depth: Int = 22, _ test: (Element) -> Bool) -> Element? {
    if test(e) { return e }
    if depth > 0 {
      for c in children(e) {
        if let hit = find(c, depth:depth-1, test) { return hit }
      }
    }
    return nil
  }
  private func page() -> Element? {
    for window in attr(root,"AXWindows") as [Element]? ?? [] {
      if let area = find(window, depth:10, { e in
        guard self.string(e,"AXRole") == "AXWebArea" else { return false }
        return self.url(e) == "chrome://doubao-chat/chat" || self.url(e).hasPrefix(self.prefix)
      }) { return area }
    }
    return nil
  }
  private func sidebar(_ area: Element) throws -> Element {
    guard let panel = find(area, depth:10, { self.string($0,"AXDOMIdentifier") == "flow_chat_sidebar" })
    else { throw missing }
    // Check the visible account control, never match a nickname in a chat title.
    guard find(panel, depth:5, { e in
      guard self.string(e,"AXRole") == "AXPopUpButton" else { return false }
      let match = self.children(e).contains { child in
        guard self.string(child,"AXRole") == "AXImage",
              let u = self.attr(child,"AXURL") as URL? else { return false }
        return u.lastPathComponent.split(separator:"~").first.map(String.init) == self.avatar
      }
      return match && self.find(e, depth:3, {
        self.string($0,"AXRole") == "AXStaticText" && self.string($0,"AXValue") == self.name
      }) != nil
    }) != nil else { throw changed }
    return panel
  }
  private struct ThreadLink {
    let element: Element
    let id: String
    let cid: String
    let title: String
  }
  private func links(_ panel: Element) -> [ThreadLink] {
    var items = [ThreadLink]()
    func visit(_ e: Element, _ depth: Int) {
      guard depth < 18, items.count < 200 else { return }
      let dom = string(e,"AXDOMIdentifier")
      if dom.hasPrefix("conversation_"), string(e,"AXRole") == "AXLink" {
        let cid = String(dom.dropFirst("conversation_".count))
        guard cid.range(of:"^[0-9]{4,32}$", options:.regularExpression) != nil,
              url(e) == prefix + cid, !items.contains(where:{$0.cid == cid}) else { return }
        let id = SHA256.hash(data:Data((owner + "\n" + cid).utf8)).map{String(format:"%02x",$0)}.joined()
        let title = String(string(e,"AXDescription").prefix(120))
        items.append(ThreadLink(element:e,id:id,cid:cid,title:title.isEmpty ? "豆包工作对话" : title))
        return
      }
      for child in children(e) { visit(child,depth+1) }
    }
    visit(panel,0)
    return items
  }

  private func text(_ node: Element, depth: Int = 14) -> String {
    let role = string(node,"AXRole")
    if role == "AXStaticText" { return String(string(node,"AXValue").prefix(2500)) }
    if depth <= 0 || ["AXButton","AXPopUpButton","AXImage","AXTextArea","AXTextField"].contains(role) { return "" }
    if classes(node).contains(where:{
      let c = $0.lowercased()
      return ["thinking","reasoning","code-block","tool-call","tool-result","artifact","attachment","reference-card"].contains(where:c.contains)
    }) { return "" }
    var result = ""
    for child in children(node) {
      let part = text(child, depth:depth-1)
      if !part.isEmpty { result += (result.isEmpty ? "" : " ") + part }
      if result.count >= 2500 { break }
    }
    return String(result.prefix(2500))
  }

  private func turns(_ area: Element) -> [[String:String]] {
    guard let list = find(area, depth:14, { self.classes($0).contains(where:{$0.hasPrefix("message-list-")}) }),
          let rows = find(list,depth:5,{ self.classes($0).contains("list_items") }) else { return [] }
    var result = [[String:String]]()
    var prompt = ""
    for row in children(rows) where classes(row).contains("v_list_row") {
      let parts = children(row)
      guard let body = parts.first else { continue }
      if classes(body).contains(where:{$0.hasPrefix("v_list_")}) { continue }
      let layout = classes(body)
      let reply = parts.contains { ["朗读","Read aloud"].contains(string($0,"AXDescription")) }
      if reply && layout.contains("grid") {
        // Skip the activity timeline. Only rendered response blocks belong to this answer.
        let blocks = children(body).flatMap(children)
        let answer = blocks.filter { node in
          classes(node).contains(where:{$0.hasPrefix("container-") || $0.contains("markdown")})
        }.map { text($0) }.filter{!$0.isEmpty}.joined(separator:"\n")
        if !answer.isEmpty {
          result.append(["question":prompt,"answer":String(answer.prefix(2500))])
        }
        prompt = ""
      } else if layout.contains("max-w-full") && layout.contains("min-w-0") && !layout.contains("grid") {
        prompt = String(text(body).prefix(800))
      } else {
        prompt = ""
      }
    }
    return result
  }

  func read(_ selected: [String]) throws -> [String:Any] {
    guard selected.count <= 50, Set(selected).count == selected.count else {
      throw Failure("请每次选择最多 50 条对话。")
    }
    // Chromium can populate the accessibility tree asynchronously on first use.
    var area: Element?
    for _ in 0..<30 {
      area = page()
      if area != nil { break }
      Thread.sleep(forTimeInterval:0.15)
    }
    guard let area else { throw missing }
    let panel = try sidebar(area)
    let threads = links(panel)
    if selected.isEmpty {
      return ["projects":threads.map { ["id":$0.id,"cwd":$0.title] }]
    }
    let original = url(area)
    var expected = original
    var chats = [[String:Any]]()
    defer {
      if original != expected, let active = page(), url(active) == expected,
         let current = try? sidebar(active) {
        let previous = links(current).first(where:{ prefix + $0.cid == original })?.element
        let home = original == "chrome://doubao-chat/chat" ? find(current, depth:7, {
          self.string($0,"AXRole") == "AXButton" && self.string($0,"AXTitle").hasPrefix("新工作任务")
        }) : nil
        if let back = previous ?? home { AXUIElementPerformAction(back,kAXPressAction as CFString) }
      }
    }
    for (index,id) in selected.enumerated() {
      guard let active = page(), url(active) == expected,
            let link = links(try sidebar(active)).first(where:{$0.id == id}) else {
        throw Failure("找不到所选历史对话。请在豆包工作侧栏显示这些对话，再刷新列表。")
      }
      let target = prefix + link.cid
      if expected != target {
        guard AXUIElementPerformAction(link.element,kAXPressAction as CFString) == .success else { throw missing }
        Thread.sleep(forTimeInterval:0.45)
      }
      var last = [[String:String]]()
      for _ in 0..<25 {
        Thread.sleep(forTimeInterval:0.16)
        guard let current = page() else { continue }
        if url(current) == target {
          expected = target
          _ = try sidebar(current)
          let messages = turns(current)
          guard url(current) == target else { throw changed }
          if !messages.isEmpty && messages == last {
            chats.append(["cid":link.cid,"title":link.title,"turns":messages])
            break
          }
          last = messages
        } else if url(current) != expected { throw changed }
      }
      guard chats.count > index else {
        throw Failure("第 \(chats.count + 1) 条对话未读到稳定的文字回复。请等加载完成或取消勾选后重试，本次未保存。")
      }
    }
    return ["owner":owner,"chats":chats]
  }
}

extension DoubaoReader {
  // Only submit to a blank, local Work task. Never use the clipboard or global keys.
  func submitImage(_ prompt: String) throws {
    let blank = "chrome://doubao-chat/chat"
    let unavailable = Failure("请在豆包工作打开空白「新工作任务」，选择本地电脑，展开侧栏并清空输入框。")
    guard let area = page(), url(area) == blank else { throw unavailable }
    _ = try sidebar(area)
    guard find(area, depth:22, { self.string($0,"AXRole") == "AXButton" &&
      self.string($0,"AXTitle") == "本地电脑" }) != nil,
      let field = find(area, depth:22, { self.string($0,"AXRole") == "AXTextArea" &&
        self.classes($0).contains("ProseMirror") }),
      find(field, depth:3, {self.classes($0).contains("is-editor-empty")}) != nil,
      find(area, depth:22, {self.string($0,"AXDescription") == "发送"}) == nil
    else { throw unavailable }
    guard AXUIElementSetAttributeValue(field,kAXValueAttribute as CFString,prompt as CFString) == .success
      else { throw unavailable }
    Thread.sleep(forTimeInterval:0.5)
    guard let live = page(), url(live) == blank, CFEqual(area,live),
          let send = find(live,depth:22,{self.string($0,"AXRole") == "AXButton" &&
            self.string($0,"AXDescription") == "发送"}) else { throw unavailable }
    _ = try sidebar(live)
    guard string(field,"AXValue") == prompt else { throw unavailable }
    guard AXUIElementPerformAction(send,kAXPressAction as CFString) == .success else {
      throw Failure("发送状态未知，请先查看豆包工作，不要重复提交。")
    }
  }
}
