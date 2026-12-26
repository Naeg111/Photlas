import XCTest
@testable import PhotlasAuthCore

/// Spec#164: ほかの処理が、ログインしているかを確かめるときのテスト
final class LoginStateTests: XCTestCase {
    private let saved = StoredSession(refreshToken: "refresh-1", accessToken: "access-1", userJSON: "{}")

    private func isLoggedIn(_ store: FakeSessionStore, isMarked: Bool = true) throws -> Bool {
        try LoginState(store: store, installMarker: FakeInstallMarker(isMarked: isMarked)).isLoggedIn()
    }

    func test_isLoggedIn_savedLogin_returnsTrue() throws {
        XCTAssertTrue(try isLoggedIn(FakeSessionStore(session: saved)))
        XCTAssertFalse(try isLoggedIn(FakeSessionStore()))
    }

    func test_isLoggedIn_loginLeftFromPreviousInstall_returnsFalse() throws {
        XCTAssertFalse(try isLoggedIn(FakeSessionStore(session: saved), isMarked: false))
    }

    func test_isLoggedIn_storeUnavailable_throws() {
        // 読めないだけなのに「ログインしていない」とみなすと、位置の記録を消してしまう
        let store = FakeSessionStore(session: saved)
        store.breakDown()
        XCTAssertThrowsError(try isLoggedIn(store, isMarked: false))
    }

    func test_loginEndHandlers_severalHandlers_runsAll() {
        // Given
        let handlers = LoginEndHandlers()
        let calls = EndedLogins()
        handlers.add { calls.append($0, whileSaved: nil) }
        handlers.add { calls.append($0, whileSaved: nil) }

        // When
        handlers.run(.expired)

        // Then
        XCTAssertEqual(calls.all.map(\.end), [.expired, .expired])
    }
}
