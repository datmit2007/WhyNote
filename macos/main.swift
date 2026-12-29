import AppKit
import WebKit
import PDFKit
import WhyNoteFiles

final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var web: WKWebView!
    private var book: Notebook!
    private var ready = false, closing = false
    private var incoming: [URL] = []
    private let files = DispatchQueue(label:"WhyNote.files")
    private let updates = Updates()
    private let lan = DesktopServer()
    private let test = ProcessInfo.processInfo.arguments.contains("--self-test")
    private var testRoot: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            let base = try FileManager.default.url(for:.applicationSupportDirectory, in:.userDomainMask,
                                                   appropriateFor:nil, create:true)
            let root = (test ? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString) :
                base.appendingPathComponent("WhyNote"))
            if test { testRoot = root }
            book = try Notebook(documents:root,support:root)
        } catch {
            if !test { NSAlert(error:error).runModal() }
            exit(1)
        }
        let config = WKWebViewConfiguration()
        EditorResources.configure(config,directory:Bundle.main.resourceURL!.appendingPathComponent("ui"))
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"macNotebook")
        if test { config.websiteDataStore = .nonPersistent() }
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:1220,height:780),
            styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        window.minSize = NSSize(width:820,height:540)
        window.isReleasedWhenClosed = false
        window.title = "WhyNote"
        window.center()
        window.delegate = self
        web = WKWebView(frame:window.contentView!.bounds, configuration:config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsMagnification = false
        web.underPageBackgroundColor = .windowBackgroundColor
        window.contentView = web
        lan.answer = { [weak self] text, done in
            self?.web.callAsyncJavaScript("return await window.whyNoteDesktopRequest(text)",arguments:["text":text],
                in:nil,in:.page) { result in done((try? result.get()) as? String) }
        }
        if !test {
            window.setFrameAutosaveName("Notebook")
            menus()
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(web)
            NSApp.activate(ignoringOtherApps:true)
        }
        web.load(URLRequest(url:EditorResources.start))
        if test { DispatchQueue.main.asyncAfter(deadline:.now()+30){ exit(2) } }
    }
    private func menus() {
        let menu = NSMenu()
        func submenu(_ name:String) -> NSMenu {
            let item = NSMenuItem()
            menu.addItem(item)
            let list = NSMenu(title:name)
            item.submenu = list
            return list
        }
        let app = submenu("WhyNote")
        app.addItem(withTitle:"Settings…",action:#selector(settings),keyEquivalent:",").target = self
        app.addItem(.separator())
        app.addItem(withTitle:"Hide WhyNote",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"Quit WhyNote",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let edit = submenu("Edit")
        for (label, action, key) in [("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")] {
            edit.addItem(withTitle:label,action:Selector(action),keyEquivalent:key)
        }
        let view = submenu("Window")
        view.addItem(withTitle:"Minimize",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        view.addItem(withTitle:"Close",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        NSApp.mainMenu = menu
    }
    @objc func settings() { web.evaluateJavaScript("document.getElementById('settings').click()") }
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.isFileURL && url.pathExtension.lowercased() == "wnote" {
            incoming.append(url)
            if ready { signal() }
        }
    }
    private func signal() { web.evaluateJavaScript("window.dispatchEvent(new Event('openPage'))") }
    func windowShouldClose(_ sender: NSWindow) -> Bool { NSApp.terminate(nil); return false }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard ready else { return .terminateNow }
        guard !closing else { return .terminateLater }
        closing = true
        web.callAsyncJavaScript("await window.whyNoteSave()",arguments:[:],in:nil,in:.page) { [self] result in
            closing = false
            switch result {
            case .success: sender.reply(toApplicationShouldTerminate:true)
            case .failure:
                let alert = NSAlert()
                alert.messageText = "Changes could not be saved. Try again or save a copy."
                alert.runModal()
                sender.reply(toApplicationShouldTerminate:false)
            }
        }
        return .terminateLater
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == EditorResources.start ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.beginSheetModal(for:window) { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }
    private func testEditor() {
        let js = """
        const draw=await import('whynote-ui://app/drawing.js')
        const store=await import('whynote-ui://app/store.js')
        const ui=await import('whynote-ui://app/ui.js')
        if (!ui.isMac || ui.isIPad || !store.doc.items.length) throw Error('Wrong editor')
        const initial = store.doc.items.length
        draw.choose('lasso')
        draw.selection.add(store.doc.items.at(-1))
        draw.layout('90%')
        document.querySelector('.selectionBar button').click()
        document.querySelector('.selectionBar button:last-child').click()
        if (store.doc.items.length!==initial-1) throw Error('Lasso')
        draw.step(true)
        await window.whyNoteSave()
        if ((await ui.host('read',{path:store.path})).doc.items.length!==initial) throw Error('Persist')
        document.getElementById('settings').click()
        document.querySelector('#categories button[aria-label="Updates"]').click()
        if (!document.querySelector('article').innerText.includes('WhyNote 1.4 (20)') || document.querySelector('article .switch')) throw Error('Updates')
        return 'OK'
        """
        web.callAsyncJavaScript(js,arguments:[:],in:nil,in:.page) { [self] result in
            print(result)
            let ok = (try? result.get()) as? String == "OK"
            if let testRoot { try? FileManager.default.removeItem(at:testRoot) }
            exit(ok ? 0 : 3)
        }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?,String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == EditorResources.start,
              let args = message.body as? [String:Any], let op = args["op"] as? String else {
            reply(nil,"Invalid request."); return
        }
        let notebook = book!
        func background(_ work: @escaping () throws -> Any) {
            files.async {
                let result = Result { try work() }
                DispatchQueue.main.async {
                    switch result {
                    case .success(let value): reply(value,nil)
                    case .failure(let error): reply(nil,error.localizedDescription)
                    }
                }
            }
        }
        switch op {
        case "ready":
            ready = true
            reply(true,nil)
            for _ in incoming { signal() }
            if test { DispatchQueue.main.async { self.testEditor() } }
        case "frame": reply(true,nil)
        case "openPage":
            guard !incoming.isEmpty else { reply(nil,"No file selected."); return }
            let url = incoming.removeFirst()
            background { try notebook.openFile(url) }
        case "notes","exports":
            NSWorkspace.shared.open(op == "notes" ? notebook.notes : notebook.exports)
            reply(true,nil)
        case "lanName": reply(Host.current().localizedName ?? "Mac",nil)
        case "lanExchange":
            guard let code = args["invite"] as? String, let text = args["text"] as? String
            else { reply(nil,"Missing invitation."); return }
            do {
                try LanExchange(invite:code,text:text,computer:args["computer"] as? String).run(reply)
            } catch { reply(nil,error.localizedDescription) }
        case "lanRemember":
            background {
                let update = args["invite"] as? String
                let data = try Vault.value("WindowsPair",write:update?.data(using:.utf8),delete:update == "")
                return data.flatMap { String(data:$0,encoding:.utf8) } ?? ""
            }
        case "lanCheckpoint":
            guard let id = args["page"] as? String else { reply(nil,"Missing page."); return }
            background { try LanExchange.checkpoint(id,write:args["text"] as? String,directory:notebook.notes.deletingLastPathComponent()) }
        case "lanStart": lan.start(restore:args["restore"] as? Bool == true,reverse:args["reverse"] as? String,reply:reply)
        case "lanStop","lanForget":
            lan.stop()
            background {
                if op == "lanForget" { _ = try Vault.value("Wi-Fi",delete:true) }
                return true
            }
        case "pdf":
            guard let name = args["name"] as? String, let w = args["w"] as? Double,
                  let h = args["h"] as? Double, (100...300).contains(w), (100...450).contains(h)
            else { reply(nil,"Invalid page size."); return }
            let info = NSPrintInfo()
            info.paperSize = NSSize(width:w*72/25.4,height:h*72/25.4)
            info.topMargin = 0; info.leftMargin = 0; info.rightMargin = 0; info.bottomMargin = 0
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".pdf")
            info.jobDisposition = .save
            info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = url
            let printJob = web.printOperation(with:info)
            printJob.showsPrintPanel = false
            printJob.showsProgressPanel = false
            guard printJob.run() else { reply(nil,"Export failed."); return }
            background {
                defer { try? FileManager.default.removeItem(at:url) }
                return try notebook.exportPDF(Data(contentsOf:url),name:name).lastPathComponent
            }
        case "updateCheck","updateConnect","updateDownload","updateInstall":
            if test { reply(["connected":false],nil); return }
            Task { @MainActor [self] in
                do {
                    if op == "updateInstall" {
                        try await updates.install()
                        ready = false
                        reply(true,nil)
                        NSApp.terminate(nil)
                    } else if op == "updateDownload" {
                        try await updates.download()
                        reply(true,nil)
                    } else {
                        let input = op == "updateConnect" ? updates.prompt() : nil
                        reply(try await updates.check(input),nil)
                    }
                } catch { reply(nil,error.localizedDescription) }
            }
        default:
            background {
                let value = try notebook.perform(op,args)
                if op == "list", var data = value as? [String:Any] {
                    data["notes"] = notebook.notes.path
                    data["exports"] = notebook.exports.path
                    return data
                }
                return value
            }
        }
    }
}
let app = NSApplication.shared
let desktop = Desktop()
app.setActivationPolicy(ProcessInfo.processInfo.arguments.contains("--self-test") ? .prohibited : .regular)
app.delegate = desktop
app.run()
