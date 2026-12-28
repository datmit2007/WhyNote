import UIKit
import VisionKit
import WebKit
import WhyNoteFiles

final class EditorController: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var tabletInvite: TabletInvitation?
    private var scanReply: ((Any?, String?) -> Void)?
    private var editor: WKWebView!
    private var notebook: Notebook!
    private let io = DispatchQueue(label: "WhyNote.files", qos: .userInitiated)
    private var ready = false
    private var filesToOpen: [URL] = []
    private var lastPDF: URL?
    private var saveTask = UIBackgroundTaskIdentifier.invalid
    private var lightInk = true
    override var preferredStatusBarStyle: UIStatusBarStyle { lightInk ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.106, alpha: 1)
        do {
            let files = FileManager.default
            notebook = try Notebook(documents: files.url(for: .documentDirectory, in: .userDomainMask,
                                                          appropriateFor: nil, create: true),
                                    support: files.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                        appropriateFor: nil, create: true))
        } catch {
            showStartupError(error.localizedDescription)
            return
        }
        let config = WKWebViewConfiguration()
        let ui = Bundle.main.bundleURL.appendingPathComponent("ui", isDirectory: true)
        EditorResources.configure(config, directory: ui)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "notebook")
        editor = WKWebView(frame: .zero, configuration: config)
        editor.navigationDelegate = self
        editor.isOpaque = false
        editor.scrollView.bounces = false
        editor.scrollView.showsVerticalScrollIndicator = false
        editor.scrollView.showsHorizontalScrollIndicator = false
        editor.scrollView.contentInsetAdjustmentBehavior = .never
        editor.scrollView.pinchGestureRecognizer?.isEnabled = false
        editor.allowsLinkPreview = false
        editor.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(editor)
        let samples = PencilSamples(target: nil, action: nil)
        samples.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        samples.cancelsTouchesInView = false
        samples.delaysTouchesBegan = false
        samples.delaysTouchesEnded = false
        editor.addGestureRecognizer(samples)
        let palm = PalmContacts(target: nil, action: nil)
        palm.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        palm.cancelsTouchesInView = false
        palm.delaysTouchesBegan = false
        palm.delaysTouchesEnded = false
        editor.addGestureRecognizer(palm)
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        view.addInteraction(pencil)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            editor.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            editor.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            editor.topAnchor.constraint(equalTo: safe.topAnchor),
            editor.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        ])
        editor.load(URLRequest(url: EditorResources.start))
    }

    private func showStartupError(_ message: String) {
        let label = UILabel()
        label.text = "Could not open WhyNote.\n" + message
        label.textColor = .white
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            label.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == EditorResources.start
                        ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        webView.load(URLRequest(url: EditorResources.start))
    }

    func open(_ url: URL) {
        filesToOpen.append(url)
        if ready { signalOpen() }
    }
    private func signalOpen() {
        editor.evaluateJavaScript("window.dispatchEvent(new Event('openPage')); void 0")
    }

    func saveBeforeSuspending() {
        guard ready, saveTask == .invalid else { return }
        saveTask = UIApplication.shared.beginBackgroundTask(withName: "Save WhyNote page") { [weak self] in
            self?.endSave()
        }
        editor.callAsyncJavaScript("await window.whyNoteSave()", arguments: [:], in: nil, in: .page) {
            [weak self] _ in self?.endSave()
        }
    }
    private func endSave() {
        guard saveTask != .invalid else { return }
        let task = saveTask
        saveTask = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    private func share(_ url: URL) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.maxX - 48, y: view.safeAreaInsets.top + 46,
                                        width: 1, height: 1)
        }
        present(sheet, animated: true)
    }

    private func frameColor(_ text: String) {
        guard text.count == 7, text.first == "#", let rgb = Int(text.dropFirst(), radix: 16) else { return }
        let r = CGFloat((rgb >> 16) & 255) / 255, g = CGFloat((rgb >> 8) & 255) / 255, b = CGFloat(rgb & 255) / 255
        view.backgroundColor = UIColor(red: r, green: g, blue: b, alpha: 1)
        lightInk = 0.299 * r + 0.587 * g + 0.114 * b < 0.5
        setNeedsStatusBarAppearanceUpdate()
    }

    private func printPDF(width: Double, height: Double) throws -> Data {
        guard (100...300).contains(width), (100...450).contains(height) else {
            throw EditorError("Invalid page size.")
        }
        let paper = CGRect(x: 0, y: 0, width: width * 72 / 25.4, height: height * 72 / 25.4)
        let renderer = PageRenderer(bounds: paper)
        renderer.addPrintFormatter(editor.viewPrintFormatter(), startingAtPageAt: 0)
        let count = renderer.numberOfPages
        guard (1...500).contains(count) else { throw EditorError("Could not paginate this PDF.") }
        renderer.prepare(forDrawingPages: NSRange(location: 0, length: count))
        return UIGraphicsPDFRenderer(bounds: paper).pdfData { context in
            for page in 0..<count {
                context.beginPage()
                renderer.drawPage(at: page, in: paper)
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == EditorResources.start,
              let args = message.body as? [String: Any], let op = args["op"] as? String else {
            replyHandler(nil, "Invalid request.")
            return
        }
        let library = notebook!
        func background(_ work: @escaping () throws -> Any) {
            io.async {
                let result = Result { try work() }
                DispatchQueue.main.async {
                    switch result {
                    case .success(let value): replyHandler(value, nil)
                    case .failure(let error): replyHandler(nil, error.localizedDescription)
                    }
                }
            }
        }
        do {
            switch op {
            case "ready":
                ready = true
                replyHandler(true, nil)
                for _ in filesToOpen { signalOpen() }
            case "frame":
                frameColor(args["color"] as? String ?? "")
                replyHandler(true, nil)
            case "openPage":
                guard !filesToOpen.isEmpty else { throw EditorError("No page selected.") }
                let url = filesToOpen.removeFirst()
                background {
                    let granted = url.startAccessingSecurityScopedResource()
                    defer { if granted { url.stopAccessingSecurityScopedResource() } }
                    return try library.openFile(url)
                }
            case "lanScan":
                guard DataScannerViewController.isSupported, scanReply == nil,
                      presentedViewController == nil else {
                    throw EditorError("Scanner unavailable. Paste an invitation instead.")
                }
                let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])])
                scanner.delegate = self
                scanner.navigationItem.leftBarButtonItem = UIBarButtonItem(
                    barButtonSystemItem: .cancel, target: self, action: #selector(cancelScanner))
                scanner.title = "Scan the desktop invitation"
                let nav = UINavigationController(rootViewController: scanner)
                nav.isModalInPresentation = true
                scanReply = replyHandler
                present(nav, animated: true) {
                    do { try scanner.startScanning() }
                    catch { self.endScan(nil, "Allow camera access or paste an invitation.") }
                }
            case "lanName":
                replyHandler(UIDevice.current.name, nil)
            case "lanRemember":
                background { try PairingKey.value(args["invite"] as? String) }
            case "lanOffer":
                tabletInvite?.cancel()
                let offer = try TabletInvitation()
                tabletInvite = offer
                offer.show(replyHandler) { [weak self] invitation in
                    self?.editor.callAsyncJavaScript("window.whyNoteJoin?.(invitation)",
                        arguments: ["invitation": invitation], in: nil, in: .page, completionHandler: nil)
                }
            case "lanCancel":
                tabletInvite?.cancel()
                tabletInvite = nil
                replyHandler(true, nil)
            case "lanExchange":
                guard let code = args["invite"] as? String, let text = args["text"] as? String
                else { throw EditorError("Missing invitation.") }
                try LanExchange(invite: code, text: text, computer: args["computer"] as? String).run(replyHandler)
            case "lanCheckpoint":
                guard let id = args["page"] as? String else { throw EditorError("Missing page.") }
                background { try LanExchange.checkpoint(id, write: args["text"] as? String) }
            case "sharePage":
                guard let id = args["path"] as? String else { throw EditorError("Choose a page.") }
                share(try library.pageURL(id))
                replyHandler(true, nil)
            case "pdf":
                guard let name = args["name"] as? String, let w = args["w"] as? Double,
                      let h = args["h"] as? Double else { throw EditorError("Invalid PDF settings.") }
                let data = try printPDF(width: w, height: h)
                background {
                    let url = try library.exportPDF(data, name: name)
                    DispatchQueue.main.async { self.lastPDF = url }
                    return url.lastPathComponent
                }
            case "sharePDF":
                guard let url = lastPDF, url.lastPathComponent == args["name"] as? String else {
                    throw EditorError("Choose an exported PDF in Files.")
                }
                share(url)
                replyHandler(true, nil)
            default: background { try library.perform(op, args) }
            }
        } catch { replyHandler(nil, error.localizedDescription) }
    }
}

extension EditorController: DataScannerViewControllerDelegate {
    @objc private func cancelScanner() { endScan("", nil) }

    private func endScan(_ value: String?, _ message: String?) {
        guard let reply = scanReply else { return }
        scanReply = nil
        dismiss(animated: true) { reply(value, message) }
    }

    func dataScanner(_ scanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
                     allItems: [RecognizedItem]) {
        for item in addedItems {
            if case .barcode(let code) = item, let text = code.payloadStringValue,
               text.count <= 96, (try? LanExchange(invite: text, text: "{}")) != nil {
                scanner.stopScanning()
                endScan(text, nil)
                return
            }
        }
    }
}

private struct EditorError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

private final class PageRenderer: UIPrintPageRenderer {
    let bounds: CGRect
    init(bounds: CGRect) { self.bounds = bounds; super.init() }
    override var printableRect: CGRect { bounds }
    override var paperRect: CGRect { bounds }
}

extension EditorController: UIPencilInteractionDelegate {
    private func togglePencilEraser() {
        guard ready, presentedViewController == nil, view.window?.isKeyWindow == true else { return }
        editor.evaluateJavaScript("window.dispatchEvent(new Event('pencilDoubleTap')); void 0")
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        togglePencilEraser()
    }

    // UIKit calls this older delegate method only on iPadOS versions before 17.5.
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        togglePencilEraser()
    }
}

// Send at most one large-contact hint per touch. WebKit still handles
// taps, panning, pinch and the keyboard with its normal recognizers.
private final class PalmContacts: UIGestureRecognizer {
    private var reported = Set<ObjectIdentifier>()
    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

    private func check(_ touches: Set<UITouch>) {
        guard let web = view as? WKWebView else { return }
        for touch in touches where touch.type == .direct && touch.majorRadius >= 40 {
            guard reported.insert(ObjectIdentifier(touch)).inserted else { continue }
            let p = touch.location(in: web)
            web.callAsyncJavaScript("window.whyNotePalm?.(x, y)",
                arguments: ["x": p.x, "y": p.y], in: nil, in: .page, completionHandler: nil)
        }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { check(touches) }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { check(touches) }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }
    override func reset() {
        super.reset()
        reported.removeAll()
    }
}

// Observe only Pencil touches. WebKit still owns hit testing, pointer capture,
// finger gestures and all editing actions. Never delay or consume a touch.
private final class PencilSamples: UIGestureRecognizer {
    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

    private func send(_ touches: Set<UITouch>, event: UIEvent, phase: String) {
        guard let web = view as? WKWebView, let touch = touches.first, touch.type == .pencil else { return }
        let samples = event.coalescedTouches(for: touch) ?? [touch]
        var coordinates: [Double] = []
        for sample in samples {
            let location = sample.preciseLocation(in: web)
            coordinates.append(Double(location.x))
            coordinates.append(Double(location.y))
        }
        web.callAsyncJavaScript("window.whyNotePencil?.(phase, points)", arguments: [
            "phase": phase, "points": coordinates
        ], in: nil, in: .page, completionHandler: nil)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        send(touches, event: event, phase: "start")
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        send(touches, event: event, phase: "move")
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        send(touches, event: event, phase: "end")
        state = .failed
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = .failed
    }
}
