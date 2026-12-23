// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "PhotlasAuthCore",
    // macOS は、単体テストを Mac の上で動かすためだけに入れている
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "PhotlasAuthCore", targets: ["PhotlasAuthCore"])
    ],
    targets: [
        .target(name: "PhotlasAuthCore"),
        .testTarget(name: "PhotlasAuthCoreTests", dependencies: ["PhotlasAuthCore"])
    ]
)
