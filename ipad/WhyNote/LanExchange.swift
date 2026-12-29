import Foundation
import Network
import CryptoKit
import Security

/// Authenticate the desktop certificate before
/// sending the invitation secret. Never store credentials in the notebook.
// After run(), mutable connection state is confined to the exchange queue.
final class LanExchange: @unchecked Sendable {
    private static let limit = 16 * 1024 * 1024
    private let queue = DispatchQueue(label: "WhyNote.exchange")
    private let connection: NWConnection
    private let key: Data
    private let initial: Data
    private let route: String
    private var serial = 0
    private var persistent = false
    // A separate connection for each peer and direction prevents a long
    // poll from delaying a Pencil update or a regular notebook transfer.
    @MainActor private static var streams = [String: LanExchange]()
    @MainActor static func exchange(_ args: [String:Any], reply: @escaping (Any?,String?) -> Void) throws {
        guard let invite = args["invite"] as? String, let text = args["text"] as? String else { throw Failure.invalid }
        let computer = args["computer"] as? String
        let service = args["service"] as? Bool == true
        guard let lane = args["lane"] as? String, lane == "push" || lane == "pull" else {
            let attempt = try LanExchange(invite: invite, text: text, computer: computer, service: service)
            // Bound only the handshake. A connected transfer keeps its full response timeout.
            attempt.run(reply, connectTimeout: args["discoverMac"] as? Bool == true ? 2.4 : 16)
            return
        }
        let index = (args["slot"] as? Int == 1 ? "1" : "0") + lane
        let route = routeID(invite, computer, service)
        if let stream = streams[index], stream.route == route, case .ready = stream.connection.state {
            let data = Data(text.utf8)
            guard (1...limit).contains(data.count) else { throw Failure.large }
            stream.queue.async {
                guard stream.reply == nil else { DispatchQueue.main.async { reply(nil,"Busy") }; return }
                stream.reply = reply
                stream.send(data)
            }
        } else {
            let stream = try LanExchange(invite: invite, text: text, computer: computer, service: service)
            streams[index]?.connection.cancel()
            streams[index] = stream
            stream.persistent = true
            stream.run(reply)
        }
    }
    private static func routeID(_ invite: String, _ computer: String?, _ service: Bool) -> String {
        invite + "|" + (computer ?? "") + (service ? "|service" : "")
    }

    private var reply: ((Any?, String?) -> Void)?

    // Derive a stable service label from the public certificate fingerprint.
    // Every route still verifies the complete pinned certificate before sending.
    static func serviceName(_ pin: Data) -> String {
        "WhyNote-" + pin.prefix(10).map { String(format: "%02x", $0) }.joined()
    }

    init(invite: String, text: String, computer: String? = nil, service: Bool = false) throws {
        let parts = invite.split(separator: "/", maxSplits: 1)
        let address = parts.first?.split(separator: ":") ?? []
        guard parts.count == 2, address.count == 2,
              let ip = IPv4Address(String(address[0])),
              let port = NWEndpoint.Port(String(address[1])), port.rawValue > 0,
              let code = Data(base64Encoded: String(parts[1])), code.count == 48 else {
            throw Failure.invalid
        }
        let bytes = Array(ip.rawValue)
        guard bytes[0] == 10 || (bytes[0] == 192 && bytes[1] == 168) ||
                (bytes[0] == 172 && (16...31).contains(bytes[1])) else { throw Failure.invalid }
        let body = Data(text.utf8)
        guard !body.isEmpty, body.count <= Self.limit else { throw Failure.large }
        let tls = NWProtocolTLS.Options()
        let pin = code.prefix(32)
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, peer, complete in
            let trust = sec_trust_copy_ref(peer).takeRetainedValue()
            guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
                  let leaf = chain.first else { complete(false); return }
            let digest = SHA256.hash(data: SecCertificateCopyData(leaf) as Data)
            complete(Data(digest) == pin)
        }, queue)
        var target = NWEndpoint.Host.ipv4(ip)
        if let computer {
            // Older pairings saved the Mac display name rather than its Bonjour label.
            // Keep the original IP route and certificate pin for both attempts.
            let label = computer.folding(options: .diacriticInsensitive, locale: nil)
                .replacingOccurrences(of: "[’']", with: "", options: .regularExpression)
                .replacingOccurrences(of: "[^a-zA-Z0-9-]+", with: "-", options: .regularExpression)
                .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
            if (1...63).contains(label.utf8.count) {
                target = NWEndpoint.Host(label + ".local")
            }
        }
        let endpoint: NWEndpoint = service
            ? .service(name: Self.serviceName(pin), type: "_whynote._tcp", domain: "local.", interface: nil)
            : .hostPort(host: target, port: port)
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        connection = NWConnection(to: endpoint, using: NWParameters(tls: tls, tcp: tcp))
        key = Data(code.suffix(16))
        initial = body
        route = Self.routeID(invite, computer, service)
    }

    enum Failure: LocalizedError {
        case invalid, large
        var errorDescription: String? {
            self == .invalid ? "Check the desktop invitation." : "Page too large for Wi-Fi sync."
        }
    }

    func run(_ result: @escaping (Any?, String?) -> Void, connectTimeout: Double = 16) {
        reply = result
        queue.asyncAfter(deadline: .now() + connectTimeout) { [weak self] in if self?.serial == 0 { self?.finish(nil) } }
        connection.stateUpdateHandler = { [self] state in
            switch state {
            case .failed, .cancelled: finish(nil)
            case .waiting:
                queue.asyncAfter(deadline: .now() + 3) { [weak self] in
                    if let self, case .waiting = self.connection.state { self.finish(nil) }
                }
            case .ready: send(initial)
            default: break
            }
        }
        connection.start(queue: queue)
    }

    private func send(_ body: Data) {
        serial += 1
        let token = serial
        let header = withUnsafeBytes(of: UInt32(body.count).bigEndian) { Data($0) }
        queue.asyncAfter(deadline: .now() + (persistent ? 4 : 16)) { [weak self] in
            guard let self, self.serial == token else { return }
            self.finish(nil)
        }
        connection.send(content: key + header + body, completion: .contentProcessed { error in
            if error != nil { self.finish(nil); return }
            self.read(4) { header in
                let size = header.reduce(0) { ($0 << 8) | Int($1) }
                guard (1...Self.limit).contains(size) else { self.finish(nil); return }
                self.read(size) { self.finish(String(data: $0, encoding: .utf8)) }
            }
        })
    }

    private func read(_ size: Int, then: @escaping (Data) -> Void) {
        var buffer = Data()
        func receiveNext() {
            let remaining = size - buffer.count
            connection.receive(minimumIncompleteLength: 1, maximumLength: min(remaining, 65536)) {
                data, _, complete, error in
                guard let data, !data.isEmpty else { self.finish(nil); return }
                buffer.append(data)
                if buffer.count == size { then(buffer) }
                else if complete || error != nil { self.finish(nil) }
                else { receiveNext() }
            }
        }
        receiveNext()
    }

    private func finish(_ text: String?) {
        if !persistent || text == nil {
            connection.stateUpdateHandler = nil
            connection.cancel()
        }
        guard let done = reply else { return }
        reply = nil
        DispatchQueue.main.async {
            done(text, text == nil ? "Check Wi-Fi, Local Network access and the invitation." : nil)
        }
    }

    // The common page is separate from preferences and exported .wnote files.
    static func checkpoint(_ id: String, write: String?, directory: URL? = nil) throws -> String {
        let root = try directory ?? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: true)
        let name = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
        let url = root.appendingPathComponent("sync-" + name + ".json")
        if let write {
            try Data(write.utf8).write(to: url, options: .atomic)
            return ""
        }
        if !FileManager.default.fileExists(atPath: url.path) { return "" }
        return try String(contentsOf: url, encoding: .utf8)
    }
}

enum PairingKey {
    static func value(_ update: String? = nil, second: Bool = false) throws -> String {
        var query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                    kSecAttrService as String: Bundle.main.bundleIdentifier! + ".wifi",
                                    kSecAttrAccount as String: second ? "Second" : "Windows"]
        if let update {
            let attrs: [String: Any] = [
                kSecValueData as String: Data(update.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            ]
            var status = update.isEmpty ? SecItemDelete(query as CFDictionary)
                : SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
            if status == errSecItemNotFound {
                if update.isEmpty { return "" }
                query.merge(attrs) { _, new in new }
                status = SecItemAdd(query as CFDictionary, nil)
            }
            guard status == errSecSuccess else { throw LanExchange.Failure.invalid }
            return ""
        }
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return "" }
        guard status == errSecSuccess, let data = result as? Data else { throw LanExchange.Failure.invalid }
        return String(decoding: data, as: UTF8.self)
    }
}

/// A short-lived invitation from iPad. Only accept an endpoint signed by
/// the Windows user who entered the displayed key.
final class TabletInvitation {
    private let listener: NWListener
    private let key: Data
    private var finished = false

    init() throws {
        listener = try NWListener(using: .tcp)
        key = SymmetricKey(size: .init(bitCount: 128)).withUnsafeBytes { Data($0) }
    }

    func cancel() {
        finished = true
        listener.cancel()
    }

    func show(_ reply: @escaping (Any?, String?) -> Void, receive: @escaping (String) -> Void) {
        var displayed = false
        listener.stateUpdateHandler = { [weak self] state in
            guard let self, !displayed else { return }
            switch state {
            case .ready:
                displayed = true
                if let ip = Self.address(), let port = listener.port {
                    reply("\(ip):\(port.rawValue)/" + key.base64EncodedString(), nil)
                } else {
                    cancel()
                    reply(nil, "Connect to Wi-Fi first.")
                }
            case .failed, .cancelled:
                displayed = true
                reply(nil, "Could not start pairing.")
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { connection.cancel() }
            connection.receive(minimumIncompleteLength: 70, maximumLength: 70) { [weak self] data, _, _, _ in
                defer { connection.cancel() }
                guard let self, !finished, let data, data.count == 70,
                      HMAC<SHA256>.isValidAuthenticationCode(data.suffix(32), authenticating: data.prefix(38),
                                                             using: SymmetricKey(data: key)) else { return }
                let ip = data.prefix(4).map(String.init).joined(separator: ".")
                let port = Int(data[4]) * 256 + Int(data[5])
                let code = "\(ip):\(port)/" + (Data(data[6..<38]) + key).base64EncodedString()
                guard (try? LanExchange(invite: code, text: "{}")) != nil else { return }
                cancel()
                receive(code)
            }
        }
        listener.start(queue: .main)
        DispatchQueue.main.asyncAfter(deadline: .now() + 120) { [weak self] in self?.cancel() }
    }

    static func address() -> String? {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return nil }
        defer { freeifaddrs(first) }
        var node = first
        while let current = node {
            let item = current.pointee
            node = item.ifa_next
            guard String(cString: item.ifa_name) == "en0", let addr = item.ifa_addr,
                  addr.pointee.sa_family == AF_INET else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                return String(cString: host)
            }
        }
        return nil
    }
}
