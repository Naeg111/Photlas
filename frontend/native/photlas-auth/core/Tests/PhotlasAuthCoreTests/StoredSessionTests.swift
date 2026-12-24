import XCTest
@testable import PhotlasAuthCore

/// Spec#163: 端末に保存する形のテスト
final class StoredSessionTests: XCTestCase {
    /// 失敗したら、期待値ではなく本体を直す。公開したアプリがこの形で保存していて、読めないと全員がログアウトになる
    func test_decode_formatSavedByFirstVersion_isStillReadable() throws {
        // Given
        let savedData = Data(#"{"refreshToken":"refresh-1","accessToken":"access-1","userJSON":"{\"userId\":1}"}"#.utf8)

        // When
        let session = try JSONDecoder().decode(StoredSession.self, from: savedData)

        // Then
        XCTAssertEqual(session, StoredSession(
            refreshToken: "refresh-1", accessToken: "access-1", userJSON: #"{"userId":1}"#
        ))
    }
}
