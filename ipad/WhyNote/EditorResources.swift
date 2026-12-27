import Foundation
import WebKit

/// Serves the shared editor modules and fonts from the app bundle, including on first offline launch.
final class EditorResources: NSObject, WKURLSchemeHandler {
    static let start = URL(string: "whynote-ui://app/index.html")!
    let directory: URL

    init(directory: URL) { self.directory = directory }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let types = ["html": "text/html; charset=utf-8", "css": "text/css; charset=utf-8",
                     "js": "text/javascript; charset=utf-8", "ttf": "font/ttf"]
        guard let url = task.request.url, url.host == Self.start.host,
              url.path == "/" + url.lastPathComponent, let type = types[url.pathExtension] else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        do {
            let bytes = try Data(contentsOf: directory.appendingPathComponent(url.lastPathComponent))
            guard let reply = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": type, "Access-Control-Allow-Origin": "*"])
            else { throw URLError(.badServerResponse) }
            task.didReceive(reply)
            task.didReceive(bytes)
            task.didFinish()
        } catch { task.didFailWithError(error) }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func configure(_ config: WKWebViewConfiguration, directory: URL) {
        config.setURLSchemeHandler(EditorResources(directory: directory), forURLScheme: start.scheme!)
        // WebKit can omit randomUUID on a local custom scheme. Page and item IDs remain portable UUIDs.
        let script = """
        if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { value() {
          const b = crypto.getRandomValues(new Uint8Array(16))
          b[6] = (b[6] & 15) | 64
          b[8] = (b[8] & 63) | 128
          const hex = Array.from(b, n => n.toString(16).padStart(2, '0')).join('')
          return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-')
        } })
        """
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart,
                                                                forMainFrameOnly: true))
    }
}
