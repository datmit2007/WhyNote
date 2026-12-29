import Foundation
import Network
import Security
import CryptoKit

// Desktop side of the same framed TLS protocol as Windows. Keep the
// certificate and pairing material in Keychain, outside the library.
final class DesktopServer {
    private struct Pair: Codable {
        let identity, key: Data
        var port: UInt16
    }
    private var listener: NWListener?
    private var invitation: String?
    private var address: String?
    private var clients: [ObjectIdentifier:NWConnection] = [:]
    private var generation = 0
    private let queue = DispatchQueue(label:"WhyNote.pairing")
    var answer: ((String, @escaping (String?) -> Void) -> Void)?
    typealias Reply = (Any?,String?) -> Void

    private static func privateIP(_ ip: IPv4Address) -> Bool {
        let b = Array(ip.rawValue)
        return b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && (16...31).contains(b[1]))
    }
    private static func newPair(_ key: Data?) throws -> Pair {
        let files = FileManager.default
        let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at:dir, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
        defer { try? files.removeItem(at:dir) }
        try runTool("/usr/bin/openssl",["req","-x509","-newkey","rsa:2048","-nodes","-sha256",
            "-keyout","key","-out","cert","-days","1825","-subj","/CN=WhyNote"], directory:dir)
        let secret = key ?? SymmetricKey(size:.bits128).withUnsafeBytes { Data($0) }
        try Data(secret.base64EncodedString().utf8).write(to:dir.appendingPathComponent("pass"))
        try runTool("/usr/bin/openssl",["pkcs12","-export","-inkey","key","-in","cert","-out","identity","-passout","file:pass"],directory:dir)
        return Pair(identity:try Data(contentsOf:dir.appendingPathComponent("identity")),
                    key:secret, port:0)
    }
    func stop() {
        generation += 1
        listener?.cancel()
        listener = nil
        invitation = nil
        for client in clients.values { client.cancel() }
        clients.removeAll()
    }
    func start(restore: Bool, reverse: String?, reply: @escaping Reply) {
        guard let host = TabletInvitation.address(), let ip = IPv4Address(host), Self.privateIP(ip) else {
            reply(nil,"Connect to private Wi-Fi first."); return
        }
        if restore, address == host, let invitation { reply(invitation,nil); return }
        stop()
        let attempt = generation
        var endpoint: NWEndpoint?
        var supplied: Data?
        if let reverse {
            let parts = reverse.split(separator:"/",maxSplits:1)
            let target = parts.first?.split(separator:":") ?? []
            guard parts.count == 2, target.count == 2, let addr = IPv4Address(String(target[0])),
                  Self.privateIP(addr), let port = NWEndpoint.Port(String(target[1])), port.rawValue >= 1024,
                  let key = Data(base64Encoded:String(parts[1])), key.count == 16 else {
                reply(nil,"Check the invitation on iPad."); return
            }
            endpoint = .hostPort(host:.ipv4(addr),port:port)
            supplied = key
        }
        let key = supplied, destination = endpoint
        queue.async { [self] in
            do {
                let pair: Pair
                if restore {
                    guard let data = try Vault.value("Wi-Fi") else { throw Failure("Pair this Mac again.") }
                    pair = try JSONDecoder().decode(Pair.self,from:data)
                } else { pair = try Self.newPair(key) }
                let options: [String:Any] = [kSecImportExportPassphrase as String:pair.key.base64EncodedString(),
                                             kSecImportToMemoryOnly as String:true]
                var items: CFArray?
                guard SecPKCS12Import(pair.identity as CFData, options as CFDictionary, &items) == errSecSuccess,
                      let row = (items as? [[String:Any]])?.first, let value = row[kSecImportItemIdentity as String]
                else { throw Failure("Could not load Wi-Fi identity.") }
                let identity = value as! SecIdentity
                var leaf: SecCertificate?
                guard SecIdentityCopyCertificate(identity,&leaf) == errSecSuccess, let leaf,
                      let local = sec_identity_create(identity) else { throw Failure("Could not load Wi-Fi certificate.") }
                let pin = Data(SHA256.hash(data:SecCertificateCopyData(leaf) as Data))
                let tls = NWProtocolTLS.Options()
                sec_protocol_options_set_local_identity(tls.securityProtocolOptions,local)
                let tcp = NWProtocolTCP.Options()
                tcp.noDelay = true
                let params = NWParameters(tls:tls, tcp:tcp)
                params.requiredLocalEndpoint = .hostPort(host:.ipv4(ip),port:NWEndpoint.Port(rawValue:pair.port)!)
                let service = try NWListener(using:params)
                service.service = NWListener.Service(name: LanExchange.serviceName(pin), type: "_whynote._tcp")
                DispatchQueue.main.async { [service] in
                    guard attempt == self.generation else { reply(nil,"Pairing cancelled."); return }
                    self.listener = service
                    var pending = true
                    service.stateUpdateHandler = { [weak self,weak service] state in
                        guard let self, let service else { return }
                        switch state {
                        case .ready where pending:
                            pending = false
                            guard let port = service.port else { reply(nil,"No Wi-Fi port."); return }
                            var record = pair
                            record.port = port.rawValue
                            do {
                                if !restore { _ = try Vault.value("Wi-Fi",write:JSONEncoder().encode(record)) }
                                self.address = host
                                self.invitation = "\(host):\(port.rawValue)/" + (pin + pair.key).base64EncodedString()
                                if let destination {
                                    let packet = ip.rawValue + withUnsafeBytes(of:port.rawValue.bigEndian) { Data($0) } + pin
                                    let code = HMAC<SHA256>.authenticationCode(for:packet,using:SymmetricKey(data:pair.key))
                                    let peer = NWConnection(to:destination,using:.tcp)
                                    peer.start(queue:.main)
                                    peer.send(content:packet + Data(code),completion:.contentProcessed { _ in peer.cancel() })
                                    DispatchQueue.main.asyncAfter(deadline:.now()+5) { peer.cancel() }
                                }
                                reply(self.invitation,nil)
                            } catch { self.stop(); reply(nil,error.localizedDescription) }
                        case .failed, .cancelled:
                            if attempt == self.generation { self.invitation = nil }
                            if pending { pending = false; reply(nil,"Check Local Network access.") }
                        default: break
                        }
                    }
                    service.newConnectionHandler = { [weak self] client in
                        self?.receive(client, key:pair.key)
                    }
                    service.start(queue:.main)
                }
            } catch { DispatchQueue.main.async { reply(nil,error.localizedDescription) } }
        }
    }
    private func receive(_ client: NWConnection, key: Data) {
        guard clients.count < 4, case .hostPort(.ipv4(let ip),_) = client.endpoint, Self.privateIP(ip) else {
            client.cancel(); return
        }
        let id = ObjectIdentifier(client)
        clients[id] = client
        func close() {
            client.cancel()
            clients[id] = nil
        }
        client.start(queue:.main)
        var sequence = 0
        func readFrame() {
            sequence += 1
            let token = sequence
            DispatchQueue.main.asyncAfter(deadline:.now()+20) {
                if sequence == token { close() }
            }
            client.receive(minimumIncompleteLength:20,maximumLength:20) { [self] header,_,_,_ in
                guard let header, header.count == 20, key.count == 16, clients[id] != nil else { close(); return }
                let mismatch = zip(key,header).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) }
                let count = header.suffix(4).reduce(0) { $0 << 8 | Int($1) }
                guard mismatch == 0, (1...16777216).contains(count) else { close(); return }
                client.receive(minimumIncompleteLength:count, maximumLength:count) { [self] data,_,_,_ in
                    guard clients[id] != nil, let data, data.count == count, let text = String(data:data,encoding:.utf8)
                    else { close(); return }
                    answer?(text) { result in
                        guard let result else { close(); return }
                        let bytes = Data((result.utf8.count <= 16777216 ? result : #"{"error":"Page too large"}"#).utf8)
                        let size = withUnsafeBytes(of:UInt32(bytes.count).bigEndian) { Data($0) }
                        let persistent = result.hasPrefix(#"{"ink":true"#)
                        let context: NWConnection.ContentContext = persistent ? .defaultMessage : .finalMessage
                        client.send(content: size + bytes, contentContext: context, isComplete: true,
                                    completion: .contentProcessed { error in
                            if error != nil { close(); return }
                            if persistent { readFrame(); return }
                            // The local stack can accept a full page before the tablet
                            // has received it. Let the reader close after the last byte.
                            client.receive(minimumIncompleteLength: 1, maximumLength: 1) { _, _, _, _ in
                                close()
                            }
                        })
                    }
                }
            }
        }
        readFrame()
    }
}
