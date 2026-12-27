import Foundation
import Network
import CryptoKit
import Security

/// One request per connection. Authenticate the Windows certificate before
/// sending the invitation secret. Never store credentials in the notebook.
final class LanExchange {
    private static let limit = 16 * 1024 * 1024
    private let queue = DispatchQueue(label: "WhyNote.exchange")
    private let connection: NWConnection
    private let packet: Data
    private var reply: ((Any?, String?) -> Void)?

    init(invite: String, text: String) throws {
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
        connection = NWConnection(host: .ipv4(ip), port: port, using: NWParameters(tls: tls))
        let header = withUnsafeBytes(of: UInt32(body.count).bigEndian) { Data($0) }
        packet = Data(code.suffix(16)) + header + body
    }

    enum Failure: LocalizedError {
        case invalid, large
        var errorDescription: String? {
            self == .invalid ? "Check the invitation from Windows." : "Page too large for Wi-Fi sync."
        }
    }

    func run(_ result: @escaping (Any?, String?) -> Void) {
        reply = result
        queue.asyncAfter(deadline: .now() + 24) { [weak self] in self?.finish(nil) }
        connection.stateUpdateHandler = { [self] state in
            switch state {
            case .failed, .cancelled: finish(nil)
            case .ready:
                connection.send(content: packet, completion: .contentProcessed { error in
                    if error != nil { self.finish(nil); return }
                    self.read(4) { header in
                        let size = header.reduce(0) { ($0 << 8) | Int($1) }
                        guard (1...Self.limit).contains(size) else { self.finish(nil); return }
                        self.read(size) { self.finish(String(data: $0, encoding: .utf8)) }
                    }
                })
            default: break
            }
        }
        connection.start(queue: queue)
    }

    private func read(_ size: Int, then: @escaping (Data) -> Void) {
        connection.receive(minimumIncompleteLength: size, maximumLength: size) { data, _, _, _ in
            guard let data, data.count == size else { self.finish(nil); return }
            then(data)
        }
    }

    private func finish(_ text: String?) {
        guard let done = reply else { return }
        reply = nil
        connection.stateUpdateHandler = nil
        connection.cancel()
        DispatchQueue.main.async {
            done(text, text == nil ? "Check Wi-Fi, Local Network access and the invitation." : nil)
        }
    }

    // The common page is separate from preferences and exported .wnote files.
    static func checkpoint(_ id: String, write: String?) throws -> String {
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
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
