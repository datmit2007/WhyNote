// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "WhyNoteFiles",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "WhyNoteFiles", targets: ["WhyNoteFiles"])],
    dependencies: [
        .package(url: "https://github.com/weichsel/ZIPFoundation.git", exact: "0.9.21")
    ],
    targets: [
        .target(name: "WhyNoteFiles", dependencies: ["ZIPFoundation"], path: "Sources"),
        .testTarget(name: "WhyNoteFilesTests", dependencies: ["WhyNoteFiles", "ZIPFoundation"], path: "Tests")
    ]
)
