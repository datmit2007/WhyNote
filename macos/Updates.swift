import AppKit
import CryptoKit
import Security

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

enum Vault {
    static func value(_ name: String, write data: Data? = nil, delete: Bool = false) throws -> Data? {
        var query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "io.github.datmit2007.WhyNote.mac",
            kSecAttrAccount as String: name]
        var status: OSStatus
        if delete {
            status = SecItemDelete(query as CFDictionary)
            if status == errSecItemNotFound { return nil }
        } else if let data {
            let attrs = [kSecValueData as String: data]
            status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
            if status == errSecItemNotFound {
                query.merge(attrs) { _, new in new }
                status = SecItemAdd(query as CFDictionary, nil)
            }
        } else {
            query[kSecReturnData as String] = true
            var result: CFTypeRef?
            status = SecItemCopyMatching(query as CFDictionary, &result)
            if status == errSecItemNotFound { return nil }
            if status == errSecSuccess { return result as? Data }
        }
        guard status == errSecSuccess else { throw Failure("Check Keychain access.") }
        return nil
    }
}

func runTool(_ path: String, _ args: [String], directory: URL? = nil) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = args
    process.currentDirectoryURL = directory
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { throw Failure("Could not complete " + process.executableURL!.lastPathComponent + ".") }
}

final class Updates: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    struct Release: Decodable { let build: Int; let version, macos: String }
    private var offered: Release?
    private var downloadToken: Data?
    private enum AccessError: Error { case unavailable }
    private var stage: URL?
    private let files = FileManager.default
    private let app = Bundle.main.bundleURL
    private lazy var client = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    @MainActor func prompt() -> Data? {
        let alert = NSAlert()
        alert.messageText = "Connect GitHub"
        alert.informativeText = "Paste a fine-grained token for datmit2007/WhyNote with read-only access to Contents."
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 310, height: 26))
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.addButton(withTitle: "Connect")
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Create token")
        let answer = alert.runModal()
        if answer == .alertThirdButtonReturn {
            NSWorkspace.shared.open(URL(string:"https://github.com/settings/personal-access-tokens/new")!)
        }
        guard answer == .alertFirstButtonReturn else { return nil }
        return Data(field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).utf8)
    }
    private func fetch(_ file: String, token: Data?, limit: Int) async throws -> Data {
        let url = URL(string:"https://api.github.com/repos/datmit2007/WhyNote/contents/" + file + "?ref=desktop-updates")!
        var request = URLRequest(url:url, timeoutInterval:30)
        if let token {
            let key = String(decoding: token, as: UTF8.self)
            guard key.range(of: #"^[a-zA-Z0-9_]+$"#, options:.regularExpression) != nil else { throw Failure("Invalid access.") }
            request.setValue("Bearer " + key, forHTTPHeaderField:"Authorization")
        }
        request.setValue("application/vnd.github.raw+json", forHTTPHeaderField:"Accept")
        request.setValue("WhyNote-Desktop", forHTTPHeaderField:"User-Agent")
        let (data, response) = try await client.data(for: request)
        if (response as? HTTPURLResponse)?.statusCode == 404 { throw AccessError.unavailable }
        guard (response as? HTTPURLResponse)?.statusCode == 200, data.count <= limit else {
            throw Failure("Check GitHub access and try again.")
        }
        return data
    }
    func check(_ input: Data?) async throws -> [String:Any] {
        offered = nil
        downloadToken = nil
        var token = input
        let data: Data
        do { data = try await fetch("latest.json", token:token, limit:8192) }
        catch AccessError.unavailable where input == nil {
            guard let stored = try Vault.value("GitHub") else { return ["connected":false] }
            token = stored
            data = try await fetch("latest.json", token:stored, limit:8192)
        }
        let release = try JSONDecoder().decode(Release.self, from:data)
        guard release.version.range(of:#"^\d+\.\d+(\.\d+)?$"#, options:.regularExpression) != nil,
              release.macos.count == 64 else { throw Failure("Invalid update metadata.") }
        if let input { _ = try Vault.value("GitHub", write:input) }
        let current = Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "") ?? Int.max
        offered = release.build > current ? release : nil
        downloadToken = token
        return ["connected":true, "available":offered != nil, "version":release.version, "build":release.build]
    }
    func download() async throws {
        guard let release = offered else { throw Failure("Check again.") }
        let data = try await fetch("macos.zip", token:downloadToken, limit:33554432)
        stage = try Self.unpack(data, release:release, beside:app)
    }
    static func unpack(_ data: Data, release: Release, beside app: URL) throws -> URL {
        let digest = SHA256.hash(data:data).map { String(format:"%02x", $0) }.joined()
        guard digest == release.macos else { throw Failure("Download verification failed.") }
        let files = FileManager.default
        let temp = app.deletingLastPathComponent().appendingPathComponent(".WhyNote-" + UUID().uuidString)
        try files.createDirectory(at:temp, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
        do {
            let zip = temp.appendingPathComponent("update.zip")
            try data.write(to:zip)
            try runTool("/usr/bin/ditto", ["-x","-k",zip.path,temp.path])
            try files.removeItem(at:zip)
            let next = temp.appendingPathComponent("WhyNote.app")
            guard let info = Bundle(url:next), info.bundleIdentifier == Bundle.main.bundleIdentifier,
                  info.infoDictionary?["CFBundleVersion"] as? String == String(release.build) else {
                throw Failure("Unexpected build.")
            }
            try runTool("/usr/bin/codesign", ["--verify","--deep","--strict",next.path])
            return next
        } catch {
            try? files.removeItem(at:temp)
            throw error
        }
    }
    @MainActor func install() async throws {
        guard let next = stage else { throw Failure("Check again.") }
        let old = next.deletingLastPathComponent().appendingPathComponent("Previous.app")
        try files.moveItem(at:app, to:old)
        do {
            try files.moveItem(at:next, to:app)
            let config = NSWorkspace.OpenConfiguration()
            config.createsNewApplicationInstance = true
            _ = try await NSWorkspace.shared.openApplication(at:app, configuration:config)
        } catch {
            if files.fileExists(atPath:app.path) { try files.moveItem(at:app, to:next) }
            try files.moveItem(at:old, to:app)
            throw error
        }
    }
}
