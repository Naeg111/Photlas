// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "PhotlasAuth",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "PhotlasAuth", targets: ["PhotlasAuth"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0"),
        // Mac の上だけで単体テストを動かせるよう、Capacitor に依存しない処理を別のパッケージに分ける
        .package(name: "PhotlasAuthCore", path: "core")
    ],
    targets: [
        .target(
            name: "PhotlasAuth",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "PhotlasAuthCore", package: "PhotlasAuthCore")
            ],
            path: "ios/Sources/PhotlasAuth"
        )
    ]
)
