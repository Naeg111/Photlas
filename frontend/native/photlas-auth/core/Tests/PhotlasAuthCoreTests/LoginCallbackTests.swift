import XCTest
@testable import PhotlasAuthCore

/// Spec#163: ログインの戻り先の URL の読み取りのテスト
final class LoginCallbackTests: XCTestCase {
    private let production = LoginCallback.https(host: "photlas.jp", path: "/app/auth/callback")

    private func read(_ string: String, as callback: LoginCallback? = nil) throws -> LoginCallback.Answer? {
        (callback ?? production).readAnswer(in: try XCTUnwrap(URL(string: string)))
    }

    func test_readAnswer_code_isReturned() throws {
        XCTAssertEqual(try read("https://photlas.jp/app/auth/callback?code=abc"), .code("abc"))
    }

    func test_readAnswer_error_isReturned() throws {
        XCTAssertEqual(try read("https://photlas.jp/app/auth/callback?error=USER_SUSPENDED"), .error("USER_SUSPENDED"))
    }

    func test_readAnswer_otherPlaceOrBrokenURL_isIgnored() throws {
        let unknownURLs = [
            "https://evil.example/app/auth/callback?code=abc",
            "https://photlas.jp.evil.example/app/auth/callback?code=abc",
            "http://photlas.jp/app/auth/callback?code=abc",
            "https://photlas.jp:8443/app/auth/callback?code=abc",
            "https://photlas.jp/app/auth/callback/other?code=abc",
            "photlas://app/auth/callback?code=abc",
            "https://photlas.jp/app/auth/callback",
            "https://photlas.jp/app/auth/callback?code=",
            "https://photlas.jp/app/auth/callback?token=abc",
            "https://photlas.jp/app/auth/callback?code=abc&code=def",
            "https://photlas.jp/app/auth/callback?code=abc&error=USER_SUSPENDED"
        ]
        for url in unknownURLs {
            XCTAssertNil(try read(url), url)
        }
    }

    func test_endpointCallback_https_usesSameHost() throws {
        let endpoint = try XCTUnwrap(APIEndpoint("https://photlas.jp", allowsLocalHTTP: true))

        XCTAssertEqual(endpoint.loginCallback, production)
    }

    func test_endpointCallback_localServer_usesCustomScheme() throws {
        // Given: 手元のサーバーには https の戻り先がないので、開発用のビルドだけ独自スキームにする
        let endpoint = try XCTUnwrap(APIEndpoint("http://localhost:8080", allowsLocalHTTP: true))

        // Then
        XCTAssertEqual(endpoint.loginCallback, .customScheme)
        XCTAssertEqual(try read("photlas://app/auth/callback?code=abc", as: .customScheme), .code("abc"))
        XCTAssertNil(try read("photlas://other/auth/callback?code=abc", as: .customScheme))
        XCTAssertNil(try read("https://photlas.jp/app/auth/callback?code=abc", as: .customScheme))
    }
}
