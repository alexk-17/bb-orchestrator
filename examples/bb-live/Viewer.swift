import AppKit
import WebKit

@MainActor
final class Viewer: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  var window: NSWindow!
  var page: WKWebView!

  var verification = CommandLine.arguments.contains("--verify")
  let simulation = CommandLine.arguments.contains("--demo")
  var demoURL: URL? {
    Bundle.main.url(forResource: "simulation", withExtension: "html", subdirectory: "demo")
  }
  var startURL: URL? {
    simulation ? demoURL : Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")
  }

  @objc func openDemo() {
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.createsNewApplicationInstance = true
    configuration.arguments = ["--demo"]
    NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: configuration)
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let menu = NSMenu()
    let root = menu.addItem(withTitle: "BB Live", action: nil, keyEquivalent: "")
    let appMenu = NSMenu()
    appMenu.addItem(
      withTitle: "Quit BB Live", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    root.submenu = appMenu
    if !simulation && demoURL != nil {
      appMenu.addItem(withTitle: "Open Simulation", action: #selector(openDemo), keyEquivalent: "d").target = self
      appMenu.addItem(.separator())
    }
    let item = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
    let edit = NSMenu(title: "Edit")
    for (title, action, key) in [
      ("Undo", "undo:", "z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
      ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
    }
    item.submenu = edit
    NSApp.mainMenu = menu
    let config = WKWebViewConfiguration()
    if simulation {
      config.websiteDataStore = .nonPersistent()
    } else {
      config.userContentController.add(self, name: "live")
    }
    if verification {
      config.websiteDataStore = .nonPersistent()
      config.userContentController.addUserScript(
        WKUserScript(
          source: "window.onerror=(m,u,l)=>document.title=String(m)+l",
          injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    let screen = NSScreen.main?.visibleFrame.size ?? CGSize(width: 1440, height: 900)
    let rect = NSRect(
      x: 0, y: 0, width: min(1460, screen.width * 0.95), height: min(940, screen.height - 62))
    window = NSWindow(
      contentRect: rect, styleMask: [.titled, .closable, .resizable, .miniaturizable],
      backing: .buffered, defer: false)
    window.title = simulation ? "BB Live  /  Simulation · Local only" : "BB Live  /  Projects"
    window.appearance = NSAppearance(named: .darkAqua)
    window.minSize = NSSize(width: 520, height: 600)
    page = WKWebView(frame: rect, configuration: config)
    page.navigationDelegate = self
    window.contentView = page
    window.center()
    if !verification {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
    guard let path = startURL else { exit(3) }
    if verification {
      print("Loading local app")
      fflush(stdout)
    }
    page.loadFileURL(path, allowingReadAccessTo: path.deletingLastPathComponent())
    if verification {
      Task {
        try? await Task.sleep(for: .seconds(170))
        exit(4)
      }
    }
  }
  var queued = [LeadNote]()
  var known = [String: String]()
  var inFlight: Task<Void, Never>?
  var generatedCount = 0
  func collect(_ x: [String: Any]) {
    guard let rows = x["data"] as? [[String: Any]] else { return }
    let ids = Set(rows.compactMap { $0["id"] as? String })
    known = known.filter { ids.contains($0.key) }
    queued = queued.filter { ids.contains($0.id) }
    for row in rows where row["role"] as? String != "cos" {
      guard let id = row["id"] as? String, let source = row["summary"] as? String,
        known[id] != source
      else { continue }
      known[id] = source
      queued.removeAll { $0.id == id }
      guard !source.isEmpty, let facts = row["facts"] as? [String: String], !facts.isEmpty else {
        continue
      }
      let priority = (row["active"] as? Bool == true ? 8 : 0) + (facts["block"] != nil ? 2 : 0)
      queued.append(LeadNote(id: id, source: source, facts: facts, priority: priority))
    }
    queued.sort { $0.priority > $1.priority }
    if inFlight == nil && !queued.isEmpty {
      inFlight = Task { [weak self] in
        guard let self else { return }
        while !queued.isEmpty && !Task.isCancelled {
          let item = queued.removeFirst()
          let short = (try? await LeadBrief.generate(item)) ?? [:]
          guard known[item.id] == item.source, !Task.isCancelled else { continue }
          if !short.isEmpty { generatedCount += 1 }
          _ = try? await page.callAsyncJavaScript(
            "window.liveBrief(id,source,brief)",
            arguments: ["id": item.id, "source": item.source, "brief": short], in: nil,
            contentWorld: .page)
        }
        inFlight = nil
      }
    }
  }

  var worker: Process?
  var input: Pipe?
  var reader: Task<Void, Never>?
  var verified = Set<String>()
  var tested = false

  var loaded = false
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func applicationWillTerminate(_ notification: Notification) { stop() }
  func stop() {
    reader?.cancel()
    inFlight?.cancel()
    try? input?.fileHandleForWriting.close()
    input = nil
    worker = nil
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    if url.isFileURL && url.standardizedFileURL.path == startURL?.standardizedFileURL.path {
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
    guard !simulation, action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
      url.scheme == "https", url.user == nil, url.password == nil, url.port == nil,
      url.query == nil, url.fragment == nil, !verification
    else { return }
    let safe =
      (url.host == "linear.app"
        && url.path.range(
          of: "^/[a-zA-Z0-9_-]+/issue/[A-Z0-9]+-[0-9]+/?$", options: .regularExpression) != nil)
      || (url.host == "github.com"
        && url.path.range(
          of: "^/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+/pull/[0-9]+$", options: .regularExpression) != nil)
    if safe { NSWorkspace.shared.open(url) }
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if simulation {
      if verification {
        webView.evaluateJavaScript("""
            !window.webkit?.messageHandlers?.live && document.querySelectorAll('#leads .person').length > 0 &&
            !!document.querySelector('#updates .runDial') && !!document.querySelector('button.topic')
            """) { value, _ in
          let ok = value as? Bool == true
          print("Isolated simulation", ok ? "passed" : "failed")
          exit(ok ? 0 : 6)
        }
      }
      return
    }
    if !loaded {
      loaded = true
      NSWorkspace.shared.notificationCenter.addObserver(
        self, selector: #selector(woke), name: NSWorkspace.didWakeNotification, object: nil)
      start()
    }
  }
  @objc func woke() {
    if worker?.isRunning != true { start() } else { write(["kind": "refresh"]) }
  }
  func write(_ packet: [String: Any]) {
    guard let pipe = input, var data = try? JSONSerialization.data(withJSONObject: packet) else {
      return
    }
    data.append(10)
    do { try pipe.fileHandleForWriting.write(contentsOf: data) } catch { disconnected() }
  }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, page.url?.isFileURL == true, message.name == "live",
      let body = message.body as? [String: Any], let kind = body["kind"] as? String
    else { return }
    if kind == "copy" {
      if !verification, let text = body["text"] as? String {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
      }
      return
    }
    guard
      ["refresh", "history", "recap", "settings", "catalog", "usage", "context", "send"].contains(
        kind)
    else { return }
    if kind == "send" && (verification || !window.isKeyWindow || worker?.isRunning != true) {
      page.evaluateJavaScript(
        "window.liveReceive({kind:'send',id:" + jsString(body["id"] as? String ?? "") + ",key:"
          + String(body["key"] as? Int ?? 0) + ",error:true})")
      return
    }
    if kind == "refresh" && worker?.isRunning != true {
      start()
      return
    }
    write(body)
  }
  func jsString(_ value: String) -> String {
    guard let data = try? JSONEncoder().encode(value) else { return "null" }
    return String(decoding: data, as: UTF8.self)
  }
  func start() {
    guard !simulation, worker?.isRunning != true else { return }
    let p = Process()
    let pipe = Pipe()
    let out = Pipe()
    let path = Bundle.main.url(forResource: "main", withExtension: "py")!
    let python = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"].first(
      where: FileManager.default.isExecutableFile)
    guard let python else {
      disconnected()
      return
    }
    p.executableURL = URL(fileURLWithPath: python)
    p.arguments = ["-I", "-B", "-u", path.path]
    p.standardInput = pipe
    p.standardOutput = out
    p.standardError = FileHandle.nullDevice
    p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    p.environment = [
      "HOME": NSHomeDirectory(), "USER": NSUserName(), "LOGNAME": NSUserName(),
      "PATH": NSHomeDirectory() + "/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      "LANG": "en_US.UTF-8", "TMPDIR": NSTemporaryDirectory(),
    ]
    if let url = ProcessInfo.processInfo.environment["BB_SERVER_URL"] {
      p.environment?["BB_SERVER_URL"] = url
    }
    if verification { p.environment?["BB_LIVE_VERIFY"] = "1" }
    do { try p.run() } catch {
      disconnected()
      return
    }
    input = pipe
    worker = p
    let stream = out.fileHandleForReading
    reader = Task.detached { [weak self] in
      do {
        for try await line in stream.bytes.lines {
          if Task.isCancelled { return }
          await self?.consume(line)
        }
      } catch {}
      if !Task.isCancelled { await self?.disconnected() }
    }
  }
  func disconnected() {
    worker = nil
    page.evaluateJavaScript("window.liveOffline?.()")
    if verification {
      print("reader stopped")
      exit(5)
    }
  }
  func consume(_ text: String) async {
    guard let x = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let name = x["kind"] as? String
    else { return }
    do {
      _ = try await page.callAsyncJavaScript(
        "window.liveReceive(x)", arguments: ["x": x], in: nil, contentWorld: .page)
      if name == "board" { collect(x) }
      if verification {
        if x["error"] != nil {
          print("Error", name)
          fflush(stdout)
        }
        if x["data"] != nil && x["partial"] == nil { verified.insert(name) }
        if !tested && verified.isSuperset(of: ["board", "history", "settings", "context"]) {
          tested = true
          let js = """
            const click=a=>document.querySelector('[data-action="'+a+'"]').click()
            const len=q=>document.querySelectorAll(q).length
            if(!len('.msg')||!len('#leads .person'))throw new Error('Missing messages or leads')
            if (len('#history .topics') !== len('#history .msg:not(.me)'))
              throw new Error('Missing project context')
            const meters = document.querySelectorAll('#leads .task .meter')
            if (meters.length !== len('#leads .person') ||
                [...meters].some(m => !m.offsetWidth || !m.offsetHeight))
              throw new Error('Missing lead progress bar')
            for (const meter of meters) {
              const task = meter.closest('.task')
              const lead = board.find(row => row.id === task.dataset.value)
              if (lead?.role !== 'lead') throw new Error('Unmatched progress bar')
              const count = task.querySelector('.digits')?.textContent
              if (meter.classList.contains('planMeter')) {
                const steps = lead.plan.steps.filter(step => step.state !== 'skipped')
                const done = steps.filter(step => step.state === 'done').length
                if (count !== done + '/' + steps.length || meter.children.length !== steps.length)
                  throw new Error('Incorrect plan count')
                steps.forEach(({state}, i) => {
                  const segment = meter.children[i]
                  if (!segment.offsetWidth || segment.classList.contains('past') !== (state === 'done') ||
                      segment.classList.contains('current') !== (state === 'current'))
                    throw new Error('Incorrect milestone state')
                })
              } else if (meter.hasAttribute('aria-valuenow')) {
                const percent = Number(meter.getAttribute('aria-valuenow'))
                if (count !== percent + '%' || meter.firstElementChild.style.width !== count)
                  throw new Error('Incorrect run percentage')
              }
            }
            click('monitor')
            if(document.getElementById('rail').hidden)throw new Error('Missing activity')
            click('monitor')
            const before=document.querySelector('#who').textContent
            document.querySelector('#leads .person').click()
            if(!len('#overview .talk')||document.querySelector('footer').offsetHeight)throw new Error('Missing summary')
            if (document.querySelector('#leads .contact .task')?.querySelector('.planMeter') &&
                !len('#overview .planSteps li')) throw new Error('Missing plan details')
            click('back')
            if(before!==document.querySelector('#who').textContent)throw new Error('Chat changed')
            click('picker')
            if(!len('#options button'))throw new Error('Missing models')
            click('picker')
            click('usage')
            return [len('.msg'),len('#leads .person'),meters.length,len('#leads .planMeter'),len('#providers button'),len('#options button'),len('.topics'),len('button.topic')]
            """
          print(
            "Messages, leads, progress bars, plan bars, providers, models, tagged replies, project links",
            try await page.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
              ?? "nil")
          fflush(stdout)
        }
        if tested && verified.isSuperset(of: ["usage", "recap"]) {
          print("Read checks passed", verified.sorted(), generatedCount)
          stop()
          exit(0)
        }
      }
    } catch {
      if verification {
        print("WebKit:", error)
        stop()
        exit(3)
      }
    }
  }
}
@main struct App {
  @MainActor static func main() {
    signal(SIGPIPE, SIG_IGN)
    let app = NSApplication.shared
    let viewer = Viewer()
    app.setActivationPolicy(viewer.verification ? .accessory : .regular)
    app.delegate = viewer
    withExtendedLifetime(viewer) { app.run() }
  }
}
