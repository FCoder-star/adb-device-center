import Foundation
import Darwin

/// Manages the embedded compiled Dart HTTP server process (`server-arm64` / `server-x64`),
/// configures read-only bundle resources and writable Application Support data directories,
/// and terminates the child cleanly on exit.
final class ServerProcess {
  enum ServerError: LocalizedError {
    case missingBinary(String)
    case exitedEarly(Int32, String)
    case signaled(String, Int32, String)
    case startupTimeout(String)

    var errorDescription: String? {
      switch self {
      case .missingBinary(let message):
        return message
      case .exitedEarly(let code, let logs):
        return "本地服务启动后异常退出（退出码 \(code)）。\n\n\(logs)"
      case .signaled(let binary, let signal, let logs):
        let reason = signal == SIGKILL ? "SIGKILL (9)" : "信号 \(signal)"
        return "\(binary) 被强制终止（\(reason)）。请在 macOS「控制台」中搜索 \(binary)，查看终止原因。\n\n\(logs)"
      case .startupTimeout(let logs):
        return "等待本地服务就绪超时。\n\n\(logs)"
      }
    }
  }

  private var process: Process?
  private let logQueue = DispatchQueue(label: "com.fcoder.device-center.server-logs")
  private var recentLogs: [String] = []
  private(set) var port: UInt16 = 17321

  var baseURL: URL {
    URL(string: "http://127.0.0.1:\(port)")!
  }

  func start(completion: @escaping (Result<URL, Error>) -> Void) {
    stop()
    recentLogs.removeAll()

    guard let executableURL = resolveServerBinary() else {
      completion(.failure(ServerError.missingBinary("应用包内缺少对应架构的本地服务二进制文件，请重新安装应用。")))
      return
    }

    let chosenPort = pickAvailableLoopbackPort(preferred: 17321)
    port = chosenPort

    let proc = Process()
    proc.executableURL = executableURL
    proc.environment = buildEnvironment(port: chosenPort)

    let outputPipe = Pipe()
    proc.standardOutput = outputPipe
    proc.standardError = outputPipe

    outputPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      if let text = String(data: data, encoding: .utf8) {
        self?.appendLogs(text)
      }
    }

    do {
      try proc.run()
    } catch {
      outputPipe.fileHandleForReading.readabilityHandler = nil
      completion(.failure(error))
      return
    }

    self.process = proc

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self = self else { return }
      let deadline = Date().addingTimeInterval(15.0)
      let healthURL = URL(string: "http://127.0.0.1:\(chosenPort)/api/health")!

      let config = URLSessionConfiguration.ephemeral
      config.timeoutIntervalForRequest = 1.5
      config.timeoutIntervalForResource = 1.5
      let session = URLSession(configuration: config)
      defer { session.invalidateAndCancel() }

      while Date() < deadline {
        if !proc.isRunning {
          let code = proc.terminationStatus
          let logs = self.snapshotLogs()
          let error: ServerError = proc.terminationReason == .uncaughtSignal
            ? .signaled(executableURL.lastPathComponent, code, logs)
            : .exitedEarly(code, logs)
          DispatchQueue.main.async {
            completion(.failure(error))
          }
          return
        }

        let semaphore = DispatchSemaphore(value: 0)
        var ready = false
        let task = session.dataTask(with: healthURL) { _, response, _ in
          if let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            ready = true
          }
          semaphore.signal()
        }
        task.resume()
        _ = semaphore.wait(timeout: .now() + 1.5)

        if ready {
          DispatchQueue.main.async {
            completion(.success(self.baseURL))
          }
          return
        }
        Thread.sleep(forTimeInterval: 0.15)
      }

      let logs = self.snapshotLogs()
      DispatchQueue.main.async {
        completion(.failure(ServerError.startupTimeout(logs)))
      }
    }
  }

  func stop() {
    guard let proc = process else { return }
    process = nil
    if let pipe = proc.standardOutput as? Pipe {
      pipe.fileHandleForReading.readabilityHandler = nil
    }
    guard proc.isRunning else { return }

    proc.terminate()
    let deadline = Date().addingTimeInterval(2.5)
    while proc.isRunning && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.05)
    }
    if proc.isRunning {
      kill(proc.processIdentifier, SIGKILL)
    }
  }

  func snapshotLogs() -> String {
    logQueue.sync {
      recentLogs.joined(separator: "\n")
    }
  }

  private func appendLogs(_ text: String) {
    logQueue.async {
      for line in text.split(whereSeparator: \.isNewline) {
        self.recentLogs.append(String(line))
        if self.recentLogs.count > 120 {
          self.recentLogs.removeFirst(self.recentLogs.count - 120)
        }
      }
    }
  }

  private func resolveServerBinary() -> URL? {
    let fm = FileManager.default
    let bundle = Bundle.main
    #if arch(arm64)
    let candidates = ["server-arm64", "server"]
    #else
    let candidates = ["server-x64", "server"]
    #endif

    if let macOSDir = bundle.executableURL?.deletingLastPathComponent() {
      for name in candidates {
        let url = macOSDir.appendingPathComponent(name)
        if fm.isExecutableFile(atPath: url.path) {
          return url
        }
      }
    }
    if let resourceURL = bundle.resourceURL {
      for name in candidates {
        let url = resourceURL.appendingPathComponent(name)
        if fm.isExecutableFile(atPath: url.path) {
          return url
        }
      }
    }
    return nil
  }

  private func buildEnvironment(port: UInt16) -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    let existingPath = env["PATH"] ?? ""
    let extraPaths = [
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "\(home)/Library/Android/sdk/platform-tools",
      "\(home)/Library/Android/sdk/emulator",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ]
    var merged: [String] = []
    for item in existingPath.split(separator: ":").map(String.init) + extraPaths {
      if !item.isEmpty && !merged.contains(item) {
        merged.append(item)
      }
    }
    env["PATH"] = merged.joined(separator: ":")
    env["DEVICE_CENTER_PORT"] = String(port)

    if let resourceDir = Bundle.main.resourceURL?.path {
      env["DEVICE_CENTER_PUBLIC_DIR"] = "\(resourceDir)/public"
      env["DEVICE_CENTER_TOOLS_DIR"] = "\(resourceDir)/tools"
    }

    let appSupport = FileManager.default
      .urls(for: .applicationSupportDirectory, in: .userDomainMask)
      .first?
      .appendingPathComponent("Device Center", isDirectory: true)
    if let dataDir = appSupport {
      try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
      env["DEVICE_CENTER_DATA_DIR"] = dataDir.path
    }
    return env
  }

  private func pickAvailableLoopbackPort(preferred: UInt16) -> UInt16 {
    if isPortAvailable(preferred) {
      return preferred
    }
    return findEphemeralLoopbackPort() ?? preferred
  }

  private func isPortAvailable(_ port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    if fd < 0 { return false }
    defer { close(fd) }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let result = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    return result == 0
  }

  private func findEphemeralLoopbackPort() -> UInt16? {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    if fd < 0 { return nil }
    defer { close(fd) }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = 0
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bound = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bound == 0 else { return nil }

    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let queried = withUnsafeMutablePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        getsockname(fd, $0, &length)
      }
    }
    guard queried == 0 else { return nil }
    return UInt16(bigEndian: addr.sin_port)
  }
}
