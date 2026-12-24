import XCTest
@testable import PhotlasAuthCore

/// Spec#163: ログインを始めた本人かを確かめる値（PKCE）のテスト
final class PKCETests: XCTestCase {
    func test_challenge_knownVerifier_matchesStandardExample() {
        // Given: RFC 7636 の付録 B に載っている例
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")

        XCTAssertEqual(pkce.challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    func test_init_always_makesValueServerAccepts() throws {
        // サーバーは、43〜128文字の決まった文字だけを受け付ける
        for _ in 0..<100 {
            let verifier = PKCE().verifier
            XCTAssertNotNil(verifier.wholeMatch(of: #/[A-Za-z0-9._~-]{43,128}/#), verifier)
        }
    }

    func test_init_twice_makesDifferentValues() {
        XCTAssertNotEqual(PKCE().verifier, PKCE().verifier)
    }
}
