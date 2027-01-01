import Foundation
import ZIPFoundation

/// Called on one serial queue by the editor. Notes and exports are visible in Files.
public final class Notebook {
    public let notes: URL
    public let exports: URL
    private let deleted: URL
    private let preferences: URL
    private let files = FileManager.default
    private var createdDates = [URL: (stamp: Date, created: Double)]()
    private struct Version: Equatable {
        let modified: Date?
        let size: Int?
        let inode: UInt64?
        init(_ url: URL) throws {
            let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
            modified = attrs[.modificationDate] as? Date
            size = attrs[.size] as? Int
            inode = (attrs[.systemFileNumber] as? NSNumber)?.uint64Value
        }
    }
    private var versions: [String: Version] = [:]

    public init(documents: URL, support: URL) throws {
        notes = documents.appendingPathComponent("Notes", isDirectory: true)
        exports = documents.appendingPathComponent("Exports", isDirectory: true)
        deleted = documents.appendingPathComponent("Recently Deleted", isDirectory: true)
        preferences = support.appendingPathComponent("workspace.json")
        for url in [notes, exports, support] {
            try files.createDirectory(at: url, withIntermediateDirectories: true)
        }
    }

    private func check(_ name: String) throws {
        let forbidden = CharacterSet(charactersIn: #"\/:*?"<>|"#).union(.controlCharacters)
        guard !name.isEmpty, name.utf16.count <= 100, !name.hasPrefix("."), !name.hasSuffix("."),
              name == name.trimmingCharacters(in: .whitespacesAndNewlines),
              name.rangeOfCharacter(from: forbidden) == nil,
              name.range(of: #"^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)"#,
                         options: [.regularExpression, .caseInsensitive]) == nil else {
            throw NotebookError("Use a short name without reserved characters.")
        }
    }

    private func location(_ id: String, folder: Bool = false) throws -> URL {
        let parts = id.components(separatedBy: "/")
        guard parts.count <= 12 else { throw NotebookError("Too many nested folders.") }
        var url = notes
        for (index, part) in parts.enumerated() {
            try check(part)
            url.appendPathComponent(!folder && index == parts.count - 1 ? part + ".wnote" : part)
            if (try? files.destinationOfSymbolicLink(atPath: url.path)) != nil {
                throw NotebookError("Linked paths cannot be opened.")
            }
        }
        return url
    }

    private func scan(_ dir: URL, prefix: String, pages: inout [String], folders: inout [String]) throws {
        let keys: [URLResourceKey] = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey]
        for url in try files.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys,
                                                 options: [.skipsHiddenFiles]) {
            let values = try url.resourceValues(forKeys: Set(keys))
            if values.isSymbolicLink == true { continue }
            let name = url.lastPathComponent
            if values.isDirectory == true {
                folders.append(prefix + name)
                try scan(url, prefix: prefix + name + "/", pages: &pages, folders: &folders)
            } else if values.isRegularFile == true && url.pathExtension.lowercased() == "wnote" {
                pages.append(prefix + String(name.dropLast(6)))
            }
        }
    }

    // Files and the editor can access the same notebook. Check the read version inside the coordinated write.
    private func coordinated<T>(_ url: URL, writing: Bool, _ body: (URL) throws -> T) throws -> T {
        var coordinationError: NSError?
        var outcome: Result<T, Error>?
        let action: (URL) -> Void = { location in outcome = Result { try body(location) } }
        let coordinator = NSFileCoordinator()
        if writing {
            coordinator.coordinate(writingItemAt: url, options: .forReplacing, error: &coordinationError,
                                   byAccessor: action)
        } else {
            coordinator.coordinate(readingItemAt: url, options: [], error: &coordinationError, byAccessor: action)
        }
        if let coordinationError { throw coordinationError }
        guard let outcome else { throw NotebookError("Could not access this file.") }
        return try outcome.get()
    }

    private func read(_ url: URL) throws -> JSONMap {
        var page = try PageArchive.unpack(Archive(url: url, accessMode: .read))
        if let date = try url.resourceValues(forKeys: [.creationDateKey]).creationDate {
            page["createdAt"] = ISO8601DateFormatter().string(from: date)
        }
        return page
    }

    public func openFile(_ url: URL) throws -> [String: Any] {
        guard url.isFileURL, url.pathExtension.lowercased() == "wnote" else {
            throw NotebookError("Choose a .wnote file.")
        }
        let prefix = notes.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        let path = url.resolvingSymlinksInPath().standardizedFileURL.path
        if path.hasPrefix(prefix) {
            let id = String(path.dropFirst(prefix.count).dropLast(6))
            _ = try location(id)
            return ["page": id]
        }
        return try coordinated(url, writing: false) { source in
            let size = try source.resourceValues(forKeys: [.fileSizeKey]).fileSize
            guard let size, size <= PageArchive.importLimit else { throw NotebookError("This file is too large.") }
            return ["name": source.deletingPathExtension().lastPathComponent, "data": try read(source)]
        }
    }

    public func pageURL(_ id: String) throws -> URL { try location(id) }

    public func exportPDF(_ data: Data, name: String) throws -> URL {
        try check(name)
        var number = 1
        while true {
            let filename = (number == 1 ? name : "\(name) (\(number))") + ".pdf"
            let url = exports.appendingPathComponent(filename)
            do {
                try data.write(to: url, options: .withoutOverwriting)
                return url
            } catch CocoaError.fileWriteFileExists { number += 1 }
        }
    }

    // Keep the original path with each recoverable page. Older archives only
    // have a filename. Never follow links or accept a path from the renderer.
    private func deletedPages() throws -> [(file: URL, key: String, path: String, date: Date)] {
        guard files.fileExists(atPath: deleted.path) else { return [] }
        try rejectLink(deleted)
        var result: [(URL, String, String, Date)] = []
        for dir in try files.contentsOfDirectory(at: deleted, includingPropertiesForKeys: nil) {
            guard UUID(uuidString: dir.lastPathComponent) != nil,
                  (try? rejectLink(dir)) != nil,
                  let entries = try? files.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else { continue }
            for file in entries where file.pathExtension == "wnote" {
                guard let info = try? file.resourceValues(forKeys: [.isRegularFileKey,.isSymbolicLinkKey]),
                      info.isRegularFile == true, info.isSymbolicLink != true else { continue }
                let meta = dir.appendingPathComponent(".original")
                var path = file.deletingPathExtension().lastPathComponent
                if (try? rejectLink(meta)) != nil, let value = try? String(contentsOf: meta, encoding: .utf8),
                   (try? location(value)) != nil { path = value }
                let date = (try? dir.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
                result.append((file, dir.lastPathComponent, path, date))
            }
        }
        return result.sorted { $0.3 > $1.3 }
    }

    private func rejectLink(_ url: URL) throws {
        if try url.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink == true {
            throw NotebookError("Linked paths cannot be opened.")
        }
    }

    public func perform(_ op: String, _ message: [String: Any] = [:]) throws -> Any {
        let id = message["path"] as? String ?? ""
        let folder = message["folder"] as? Bool ?? false
        switch op {
        case "deletedPages":
            return try deletedPages().map { ["key": $0.key, "path": $0.path, "date": $0.date.timeIntervalSince1970 * 1000] as JSONMap }
        case "restorePage":
            guard let key = message["key"] as? String,
                  let record = try deletedPages().first(where: { $0.key == key }) else {
                throw NotebookError("This page is no longer in Recently Deleted.")
            }
            let target = try location(id)
            // An independent recovery cannot accidentally inherit a live sync link.
            let data = try read(record.file)
            guard var doc = data["doc"] as? JSONMap, let assets = data["assets"] as? JSONMap else {
                throw NotebookError("Invalid page.")
            }
            doc["id"] = UUID().uuidString
            try files.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            _ = try perform("new", ["path": id, "doc": doc, "assets": assets])
            try? files.removeItem(at: record.file)
            try? files.removeItem(at: record.file.deletingLastPathComponent().appendingPathComponent(".original"))
            return true
        case "list":
            var pages: [String] = [], folders: [String] = []
            try scan(notes, prefix: "", pages: &pages, folders: &folders)
            var dates = [String: Double]()
            let iso = ISO8601DateFormatter()
            let precise = ISO8601DateFormatter()
            precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            for page in pages {
                guard let url = try? location(page) else { continue }
                let stamp = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
                if let cached = createdDates[url], cached.stamp == stamp {
                    dates[page] = cached.created
                    continue
                }
                let metadata = try? PageArchive.document(Archive(url: url, accessMode: .read))
                let text = metadata?["createdAt"] as? String ?? ""
                let date = precise.date(from: text) ?? iso.date(from: text) ??
                    (try? url.resourceValues(forKeys: [.creationDateKey]).creationDate)
                dates[page] = date.map { $0.timeIntervalSince1970 * 1000 }
                if let stamp, let created = dates[page] { createdDates[url] = (stamp, created) }
            }
            let settings = try? JSONSerialization.jsonObject(with: Data(contentsOf: preferences)) as? JSONMap
            return ["version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
                    "build": Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "",
                    "pages": pages.sorted(), "folders": folders.sorted(), "dates": dates, "settings": settings as Any? ?? NSNull(),
                    "notes": "On My iPad / WhyNote / Notes", "exports": "On My iPad / WhyNote / Exports"] as JSONMap
        case "prefs":
            guard let settings = message["settings"] as? JSONMap else { throw NotebookError("Invalid preferences.") }
            let backup = preferences.deletingLastPathComponent().appendingPathComponent("workspace-before-1.3.json")
            if FileManager.default.fileExists(atPath: preferences.path),
               !FileManager.default.fileExists(atPath: backup.path) {
                try FileManager.default.copyItem(at: preferences, to: backup)
            }
            try JSONSerialization.data(withJSONObject: settings).write(to: preferences, options: .atomic)
        case "folder":
            try files.createDirectory(at: location(id, folder: true), withIntermediateDirectories: false)
        case "read":
            return try coordinated(location(id), writing: false) { url in
                let page = try read(url)
                versions[id] = try Version(url)
                return page
            }
        case "import":
            guard let text = message["bytes"] as? String, text.utf8.count <= 4 * ((PageArchive.importLimit + 2) / 3),
                  let bytes = Data(base64Encoded: text), bytes.count <= PageArchive.importLimit else {
                throw NotebookError("Invalid file or file too large.")
            }
            return try PageArchive.unpack(Archive(data: bytes, accessMode: .read))
        case "new", "save":
            guard let doc = message["doc"] as? JSONMap, let assets = message["assets"] as? JSONMap else {
                throw NotebookError("Invalid page.")
            }
            try coordinated(location(id), writing: true) { url in
                let create = op == "new"
                if create {
                    guard !files.fileExists(atPath: url.path) else { throw NotebookError("Page already exists.") }
                } else {
                    guard let expected = versions[id], (try? Version(url)) == expected else {
                        throw NotebookError("This file changed outside WhyNote. Use Save a copy.")
                    }
                }
                let tmp = url.deletingLastPathComponent().appendingPathComponent(".\(UUID()).tmp")
                defer { try? files.removeItem(at: tmp) }
                try PageArchive.write(doc: doc, assets: assets, previous: create ? nil : url, to: tmp)
                if create { try files.moveItem(at: tmp, to: url) }
                else { _ = try files.replaceItemAt(url, withItemAt: tmp) }
                versions[id] = try Version(url)
            }
        case "move":
            guard let to = message["to"] as? String else { throw NotebookError("Missing name.") }
            let target = try location(to, folder: folder)
            try files.moveItem(at: location(id, folder: folder), to: target)
            for key in Array(versions.keys) where folder ? key.hasPrefix(id + "/") : key == id {
                let newID = to + key.dropFirst(id.count)
                versions.removeValue(forKey: key)
                versions[newID] = try Version(location(newID))
            }
        case "trash":
            let source = try location(id, folder: folder)
            if let expected = message["expectedID"] as? String {
                let doc = try PageArchive.document(Archive(url: source, accessMode: .read))
                guard doc["id"] as? String == expected else { throw NotebookError("The page has changed.") }
            }
            if folder, !(try files.contentsOfDirectory(atPath: source.path)).isEmpty {
                throw NotebookError("Folder is not empty.")
            }
            if message["permanent"] as? Bool == true {
                try files.removeItem(at: source)
                if !folder { versions.removeValue(forKey: id) }
                return true
            }
            try files.createDirectory(at: deleted, withIntermediateDirectories: true)
            try rejectLink(deleted)
            let recovery = deleted.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try files.createDirectory(at: recovery, withIntermediateDirectories: false)
            if !folder { try id.write(to: recovery.appendingPathComponent(".original"), atomically: true, encoding: .utf8) }
            try files.moveItem(at: source, to: recovery.appendingPathComponent(source.lastPathComponent))
            if !folder {
                versions.removeValue(forKey: id)
                return recovery.lastPathComponent
            }
        default:
            throw NotebookError("Unknown notebook command.")
        }
        return true
    }
}
