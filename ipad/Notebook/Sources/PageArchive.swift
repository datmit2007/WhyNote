import Foundation
import ZIPFoundation

struct NotebookError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

typealias JSONMap = [String: Any]

enum PageArchive {
    static let entryLimit = 32 * 1024 * 1024
    static let mediaLimit = 100 * 1024 * 1024
    static let importLimit = 110 * 1024 * 1024

    private static func mediaKey(_ name: String) throws -> String {
        guard name.range(of: #"^[a-z0-9-]{1,64}\.(png|jpeg)\z"#, options: .regularExpression) != nil else {
            throw NotebookError("Invalid image ID.")
        }
        return "media/" + name
    }

    private static func read(_ entry: Entry?, from archive: Archive, limit: Int) throws -> Data {
        guard let entry, entry.type == .file, entry.uncompressedSize <= UInt64(limit) else {
            throw NotebookError("Missing data or file too large.")
        }
        var bytes = Data()
        let checksum = try archive.extract(entry) { chunk in
            guard bytes.count + chunk.count <= limit else { throw NotebookError("File too large.") }
            bytes.append(chunk)
        }
        guard bytes.count == Int(entry.uncompressedSize), checksum == entry.checksum else {
            throw NotebookError("This page contains damaged data.")
        }
        return bytes
    }

    static func document(_ archive: Archive) throws -> JSONMap {
        let data = try read(archive["page.json"], from: archive, limit: entryLimit)
        guard let doc = try JSONSerialization.jsonObject(with: data) as? JSONMap,
              doc["version"] as? Int == 1 else { throw NotebookError("Unsupported .wnote version.") }
        return doc
    }

    static func unpack(_ archive: Archive) throws -> JSONMap {
        let doc = try document(archive)
        var assets: [String: String] = [:]
        var total = 0
        for entry in archive where entry.path.hasPrefix("media/") {
            if entry.type == .directory && entry.path == "media/" { continue }
            let file = String(entry.path.dropFirst(6))
            guard try mediaKey(file) == entry.path, assets[file] == nil else {
                throw NotebookError("Invalid or duplicate image.")
            }
            let image = try read(entry, from: archive, limit: min(entryLimit, mediaLimit - total))
            total += image.count
            assets[file] = image.base64EncodedString()
        }
        return ["doc": doc, "assets": assets]
    }

    static func write(doc: JSONMap, assets: JSONMap, previous: URL?, to output: URL) throws {
        guard doc["version"] as? Int == 1, let items = doc["items"] as? [JSONMap] else {
            throw NotebookError("Invalid page.")
        }
        let bytes = try JSONSerialization.data(withJSONObject: doc)
        guard bytes.count <= entryLimit else { throw NotebookError("Page too long. Start a new page.") }
        let images = try Set(items.filter { $0["type"] as? String == "img" }.map { item -> String in
            guard let file = item["file"] as? String else { throw NotebookError("Missing image ID.") }
            return file
        })
        guard images == Set(assets.keys) else { throw NotebookError("Incomplete image list.") }
        let old = try previous.map { try Archive(url: $0, accessMode: .read) }
        let archive = try Archive(url: output, accessMode: .create)
        func add(_ name: String, _ data: Data, _ method: CompressionMethod) throws {
            try archive.addEntry(with: name, type: .file, uncompressedSize: Int64(data.count),
                                 compressionMethod: method) { offset, length in
                let start = Int(offset)
                return data.subdata(in: start..<min(data.count, start + length))
            }
        }
        try add("page.json", bytes, .deflate)
        var total = 0
        for (file, value) in assets {
            let key = try mediaKey(file)
            let limit = min(entryLimit, mediaLimit - total)
            let data: Data
            if value is NSNull, let old {
                data = try read(old[key], from: old, limit: limit)
            } else if let base64 = value as? String, base64.utf8.count <= 4 * ((limit + 2) / 3),
                      let decoded = Data(base64Encoded: base64), decoded.count <= limit {
                data = decoded
            } else {
                throw NotebookError("Missing image or page exceeds the image limit.")
            }
            try add(key, data, .none)
            total += data.count
        }
    }
}
