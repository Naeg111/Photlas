import XCTest
@testable import PhotlasAuthCore

/// Spec#163: API の呼び先の確かめ方のテスト
final class APIEndpointTests: XCTestCase {
    func test_init_https_isAccepted() {
        let endpoint = APIEndpoint("https://photlas.jp", allowsLocalHTTP: false)

        XCTAssertEqual(endpoint?.url(for: "auth/login").absoluteString, "https://photlas.jp/api/v1/auth/login")
    }

    func test_init_httpLocalhost_isAcceptedOnlyForDevelopment() {
        XCTAssertNotNil(APIEndpoint("http://localhost:8080", allowsLocalHTTP: true))
        XCTAssertNil(APIEndpoint("http://localhost:8080", allowsLocalHTTP: false))
    }

    func test_init_unsafeURL_isRejected() {
        let unsafeURLs = [
            "http://photlas.jp",
            "http://localhost.example.com",
            "http://localhost@example.com",
            "https://user:pass@photlas.jp",
            "ftp://photlas.jp",
            "photlas.jp",
            ""
        ]
        for url in unsafeURLs {
            XCTAssertNil(APIEndpoint(url, allowsLocalHTTP: true), url)
        }
    }
}
