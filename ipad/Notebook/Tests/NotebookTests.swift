import Foundation
import XCTest
import ZIPFoundation
@testable import WhyNoteFiles

final class NotebookTests: XCTestCase {
    private var root: URL!
    private var library: Notebook!
    private let img = "exercise.png"
    private let pixels = Data([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        library = try Notebook(documents: root.appendingPathComponent("Documents"),
                               support: root.appendingPathComponent("Preferences"))
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: root) }
    private var document: [String: Any] {
        ["version": 1, "id": "page-1", "future": 123, "items": [
            ["type": "img", "id": "image-1", "file": img, "x": 41, "y": 50, "w": 1115.4, "h": 120]
        ]]
    }
    private func create() throws {
        _ = try library.perform("folder", ["path": "Notebook"])
        _ = try library.perform("new", ["path": "Notebook/Example", "doc": document,
                                         "assets": [img: pixels.base64EncodedString()]])
    }

    func testFirstPreferencesAreKeptWhenAddingAnotherDevice() throws {
        _ = try library.perform("prefs", ["settings": ["wifi": ["peer": "first"]]])
        _ = try library.perform("prefs", ["settings": ["wifi": ["peer": "first", "other": ["peer": "second"]]]])
        _ = try library.perform("prefs", ["settings": ["wifi": ["peer": "new"]]])
        let file = root.appendingPathComponent("Preferences/workspace-before-1.3.json")
        let backup = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? JSONMap
        XCTAssertEqual(backup?["wifi"] as? [String: String], ["peer": "first"])
    }

    func testPortableArchiveAndReopenAfterMovingFolder() throws {
        try create()
        let id = "Notebook/Example"
        var doc = document
        doc["items"] = (document["items"] as! [[String: Any]]) + [
            ["type": "pen", "id": "p", "x": 41, "y": 70, "d": "M0 0L12 4"]
        ]
        _ = try library.perform("save", ["path": id, "doc": doc, "assets": [img: NSNull()]])
        let before = try Data(contentsOf: library.pageURL(id))
        let archive = try Archive(data: before, accessMode: .read)
        XCTAssertEqual(Set(archive.map(\.path)), ["page.json", "media/" + img])
        let imported = try XCTUnwrap(library.perform("import", ["bytes": before.base64EncodedString()]) as? JSONMap)
        XCTAssertEqual((imported["assets"] as? [String: String])?[img], pixels.base64EncodedString())
        let importedDoc = try XCTUnwrap(imported["doc"] as? JSONMap)
        XCTAssertEqual(importedDoc["future"] as? Int, 123)
        XCTAssertEqual((importedDoc["items"] as? [JSONMap])?.last?["id"] as? String, "p")
        _ = try library.perform("move", ["path": "Notebook", "to": "Math", "folder": true])
        _ = try library.perform("save", ["path": "Math/Example", "doc": doc, "assets": [img: NSNull()]])
        XCTAssertEqual(try library.openFile(library.pageURL("Math/Example"))["page"] as? String, "Math/Example")
        let reopened = try Notebook(documents: root.appendingPathComponent("Documents"),
                                    support: root.appendingPathComponent("Preferences"))
        let listed = try reopened.perform("list") as? JSONMap
        XCTAssertEqual(listed?["pages"] as? [String], ["Math/Example"])
        XCTAssertTrue(listed?["settings"] is NSNull)
        XCTAssertNotNil(try reopened.perform("read", ["path": "Math/Example"]) as? JSONMap)
    }

    func testFailedSaveKeepsOriginalAndExternalEditIsDetected() throws {
        try create()
        let id = "Notebook/Example", url = try library.pageURL(id)
        let original = try Data(contentsOf: url)
        XCTAssertThrowsError(try library.perform("save", ["path": id, "doc": document, "assets": [:]]))
        XCTAssertEqual(try Data(contentsOf: url), original)
        XCTAssertThrowsError(try library.perform("new", ["path": id, "doc": document, "assets": [:]]))
        let external = Data("External edit".utf8)
        try external.write(to: url, options: .atomic)
        XCTAssertThrowsError(try library.perform("save", ["path": id, "doc": document, "assets": [img: NSNull()]]))
        XCTAssertEqual(try Data(contentsOf: url), external)
    }

    func testPreferencesAndRecoverableDeletion() throws {
        try create()
        _ = try library.perform("prefs", ["settings": ["zoom": "75%"]])
        let data = try library.perform("list") as? JSONMap
        XCTAssertEqual((data?["settings"] as? JSONMap)?["zoom"] as? String, "75%")
        XCTAssertThrowsError(try library.perform("trash", ["path": "Notebook", "folder": true]))
        _ = try library.perform("trash", ["path": "Notebook/Example"])
        let contents = try FileManager.default.subpathsOfDirectory(atPath: root.path)
        XCTAssertTrue(contents.contains { $0.contains("Recently Deleted/") && $0.hasSuffix("/Example.wnote") })
        XCTAssertThrowsError(try library.pageURL("../outside"))
        let pdf = Data("%PDF".utf8)
        XCTAssertEqual(try library.exportPDF(pdf, name: "Example").lastPathComponent, "Example.pdf")
        XCTAssertEqual(try library.exportPDF(pdf, name: "Example").lastPathComponent, "Example (2).pdf")
    }

    func testDeletingFolderPreservesSameNamedOpenFile() throws {
        try create()
        let id = "Notebook/Example"
        _ = try library.perform("folder", ["path": id])
        _ = try library.perform("trash", ["path": id, "folder": true])
        _ = try library.perform("save", ["path": id, "doc": document, "assets": [img: NSNull()]])
        XCTAssertNotNil(try library.perform("read", ["path": id]) as? JSONMap)
    }

    func testRecoveryNeverOverwritesOrReusesSyncIdentity() throws {
        try create()
        let id = "Notebook/Example"
        let key = try XCTUnwrap(library.perform("trash", ["path": id]) as? String)
        let records = try XCTUnwrap(library.perform("deletedPages") as? [JSONMap])
        XCTAssertEqual(records.first?["path"] as? String, id)
        XCTAssertEqual(records.first?["key"] as? String, key)
        _ = try library.perform("new", ["path": id, "doc": document, "assets": [img: pixels.base64EncodedString()]])
        XCTAssertThrowsError(try library.perform("restorePage", ["key":key, "path":id]))
        XCTAssertThrowsError(try library.perform("restorePage", ["key":key, "path":"../over"]))
        let copy = "Notebook/Example (2)"
        _ = try library.perform("restorePage", ["key":key, "path":copy])
        let restored = try XCTUnwrap(library.perform("read", ["path":copy]) as? JSONMap)
        XCTAssertEqual((restored["assets"] as? [String:String])?[img], pixels.base64EncodedString())
        XCTAssertNotEqual((restored["doc"] as? JSONMap)?["id"] as? String, "page-1")
        XCTAssertEqual((try library.perform("deletedPages") as? [JSONMap])?.count, 0)
        XCTAssertThrowsError(try library.perform("restorePage", ["key":key, "path":"Duplicate"]))
    }
}
