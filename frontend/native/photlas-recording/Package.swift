// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "PhotlasRecording",
    defaultLocalization: "en",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "PhotlasRecording", targets: ["PhotlasRecording"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0"),
        // Mac の上だけで単体テストを動かせるよう、Capacitor に依存しない処理を別のパッケージに分ける。
        // Swift のパッケージはフォルダの名前で見分けられるので、photlas-auth の core とは違う名前にする
        .package(name: "PhotlasRecordingCore", path: "recording-core"),
        // 記録を始める前のログインの確認と、ログインが終わるときの記録の削除に使う
        .package(name: "PhotlasAuth", path: "../photlas-auth"),
        .package(name: "PhotlasAuthCore", path: "../photlas-auth/core")
    ],
    targets: [
        .target(
            name: "PhotlasRecording",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "PhotlasRecordingCore", package: "PhotlasRecordingCore"),
                .product(name: "PhotlasAuth", package: "PhotlasAuth"),
                .product(name: "PhotlasAuthCore", package: "PhotlasAuthCore")
            ],
            path: "ios/Sources/PhotlasRecording",
            resources: [.process("Resources")]
        )
    ]
)
