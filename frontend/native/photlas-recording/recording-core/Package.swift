// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "PhotlasRecordingCore",
    // macOS は、単体テストを Mac の上で動かすためだけに入れている
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "PhotlasRecordingCore", targets: ["PhotlasRecordingCore"])
    ],
    targets: [
        .target(name: "PhotlasRecordingCore"),
        .testTarget(name: "PhotlasRecordingCoreTests", dependencies: ["PhotlasRecordingCore"])
    ]
)
