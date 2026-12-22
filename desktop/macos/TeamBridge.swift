import Foundation

func worker(_ name: String) -> Process {
  let task = Process()
  let resources = Bundle.main.resourceURL!
  task.executableURL = resources.appendingPathComponent("runtime/bin/python3.12")
  task.arguments = ["-I","-S","-B","-X","utf8", resources.appendingPathComponent(name + ".py").path]
  task.standardError = FileHandle.nullDevice
  return task
}

// Each worker has its own serialized request/reply channel.
final class WorkerBridge {
  var onChat: (() -> Void)?
  private var events: Pipe?
  enum Service { case team, resourcePages }
  private let service: Service
  private let queue: DispatchQueue
  init(_ service: Service) {
    self.service = service
    queue = DispatchQueue(label: service == .team ? "local.pengtou.team" : "local.pengtou.pages")
  }
  private var process: Process?
  private var input = Pipe()
  private var output = Pipe()

  func request(_ params: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
    queue.async { [self] in
      do {
        if process?.isRunning != true {
          input = Pipe()
          output = Pipe()
          let task = worker(service == .team ? "team" : "local")
          if service == .team {
            events?.fileHandleForReading.readabilityHandler = nil
            let pipe = Pipe()
            events = pipe
            task.standardError = pipe
            var env = ProcessInfo.processInfo.environment
            env["PT_CHAT_EVENTS"] = "1"
            task.environment = env
            pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
              let data = handle.availableData
              if data.isEmpty { handle.readabilityHandler = nil }
              if data.contains(0x1e) {
                DispatchQueue.main.async { [weak self] in self?.onChat?() }
              }
            }
          }
          if service == .resourcePages { task.arguments?.append("--resource-pages") }
          task.standardInput = input
          task.standardOutput = output
          try task.run()
          process = task
        }
        var line = try JSONSerialization.data(withJSONObject: params)
        line.append(10)
        try input.fileHandleForWriting.write(contentsOf: line)
        var bytes = Data()
        // A startup restore includes a bounded set of recent chat pages.
        let limit = service == .resourcePages ? 16 * 1024 * 1024 :
          (params["restoreChats"] as? Bool == true ? 8 * 1024 * 1024 : 1048576)
        while bytes.last != 10 {
          let chunk = output.fileHandleForReading.availableData
          if chunk.isEmpty || bytes.count > limit { throw CocoaError(.fileReadCorruptFile) }
          bytes.append(chunk)
        }
        let result = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
        DispatchQueue.main.async {
          if let message = result?["driverError"] as? String { reply(nil,message) }
          else { reply(result,nil) }
        }
      } catch {
        if process?.isRunning == true { process?.terminate() }
        process = nil
        let error = service == .team ? "中继进程异常，请重试。" : "无法读取本机列表，请重试。"
        DispatchQueue.main.async { reply(nil,error) }
      }
    }
  }
}
