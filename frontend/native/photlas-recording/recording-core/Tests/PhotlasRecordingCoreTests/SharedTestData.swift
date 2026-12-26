import Foundation

/// Swift・Kotlin・画面側（TypeScript）が、同じ計算をすることを確かめるための共通のデータ（`native/photlas-recording/test-data/`）
enum SharedTestData {
    private static let folder = URL(filePath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appending(path: "test-data")

    static func load<Value: Decodable>(_ type: Value.Type, from name: String) throws -> Value {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(type, from: Data(contentsOf: folder.appending(path: "\(name).json")))
    }
}
