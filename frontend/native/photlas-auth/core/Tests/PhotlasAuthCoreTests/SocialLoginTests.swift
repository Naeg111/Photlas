import CryptoKit
import XCTest
@testable import PhotlasAuthCore

/// Spec#163: Google・LINE・Apple でのログインのテスト
final class SocialLoginTests: XCTestCase {
    private let server = FakeServer()
    private let store = FakeSessionStore()
    private let pendingStore = FakePendingLoginStore()
    private let page = FakeLoginPage()
    private let appleID = FakeAppleID()
    private let clock = FakeClock()

    private let loggedInAnswer = HTTPResponse.json(200, """
        {"token":"access-1","refreshToken":"refresh-1","linkConfirmationRequired":false}
        """)
    private let linkRequiredAnswer = HTTPResponse.json(200, """
        {"linkConfirmationRequired":true,"linkConfirmationToken":"link-1","provider":"GOOGLE"}
        """)
    private let returnedURL = URL(string: "https://photlas.jp/app/auth/callback?code=code-1")!

    private func makeSession() throws -> AuthSession {
        AuthSession(
            api: AuthAPI(endpoint: try makeEndpoint(), http: server),
            store: store,
            installMarker: FakeInstallMarker(isMarked: true),
            onSaveFailure: {},
            willEndLogin: { _ in }
        )
    }

    private func makeEndpoint() throws -> APIEndpoint {
        try XCTUnwrap(APIEndpoint("https://photlas.jp", allowsLocalHTTP: false))
    }

    private func makeLogin(session: AuthSession? = nil) throws -> SocialLogin {
        let endpoint = try makeEndpoint()
        return SocialLogin(
            session: try session ?? makeSession(),
            api: AuthAPI(endpoint: endpoint, http: server),
            endpoint: endpoint,
            dependencies: .init(
                pendingStore: pendingStore, loginPage: page, appleID: appleID, now: { [clock] in clock.now }
            )
        )
    }

    private func sentJSON(at index: Int = 0) async throws -> [String: String] {
        let requests = await server.requests
        let body = try XCTUnwrap(requests[index].body)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
    }

    private func openedQuery() throws -> [String: String] {
        let url = try XCTUnwrap(page.openedURLs.last)
        let items = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }

    // MARK: - Google・LINE

    func test_logIn_google_opensAuthorizationPageForApp() async throws {
        // Given
        let login = try makeLogin()

        // When
        _ = await login.logIn(with: .google, language: "zh-TW")

        // Then
        let url = try XCTUnwrap(page.openedURLs.first)
        XCTAssertEqual(url.host(), "photlas.jp")
        XCTAssertEqual(url.path(), "/api/v1/auth/oauth2/authorization/google")
        let query = try openedQuery()
        XCTAssertEqual(query["app"], "1")
        XCTAssertEqual(query["lang"], "zh-TW")
        XCTAssertEqual(query["code_challenge"]?.count, 43)
        XCTAssertEqual(page.callbacks, [.https(host: "photlas.jp", path: "/app/auth/callback")])
    }

    func test_logIn_returnedWithCode_exchangesItWithMatchingVerifier() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(loggedInAnswer))

        // When
        let outcome = await login.logIn(with: .line, language: "ja")

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
        let requests = await server.requests
        XCTAssertEqual(requests.map(\.url.absoluteString), ["https://photlas.jp/api/v1/auth/exchange"])
        let body = try await sentJSON()
        XCTAssertEqual(body["code"], "code-1")
        XCTAssertEqual(body["clientType"], "APP")
        XCTAssertEqual(PKCE(verifier: body["codeVerifier"] ?? "").challenge, try openedQuery()["code_challenge"])
    }

    func test_logIn_succeeded_keepsRefreshTokenInsideAndForgetsVerifier() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(loggedInAnswer))

        // When
        _ = await login.logIn(with: .google, language: "ja")

        // Then: ユーザー情報は、画面側が取ってきてから saveUser で入れる
        XCTAssertEqual(store.current, StoredSession(refreshToken: "refresh-1", accessToken: "access-1", userJSON: "{}"))
        XCTAssertNil(pendingStore.current)
    }

    func test_logIn_accountAlreadyExists_returnsLinkRequestAndSavesNothing() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(linkRequiredAnswer))

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .linkRequired(LinkRequest(confirmationToken: "link-1", provider: "GOOGLE")))
        XCTAssertNil(store.current)
    }

    func test_logIn_closedByUser_returnsCancelledAndForgetsVerifier() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.cancelled)

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .cancelled)
        XCTAssertNil(pendingStore.current)
        let requests = await server.requests
        XCTAssertTrue(requests.isEmpty)
    }

    func test_logIn_pageCouldNotOpen_returnsIncomplete() async throws {
        let login = try makeLogin()
        page.prepare(.failed)

        let outcome = await login.logIn(with: .google, language: "ja")

        XCTAssertEqual(outcome, .incomplete)
    }

    func test_logIn_returnedWithError_returnsServerCode() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.returned(try XCTUnwrap(URL(string: "https://photlas.jp/app/auth/callback?error=USER_SUSPENDED"))))

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .refused(code: "USER_SUSPENDED"))
        XCTAssertNil(pendingStore.current)
    }

    func test_logIn_codeRejected_returnsServerAnswer() async throws {
        // Given
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(.json(400, #"{"code":"EXCHANGE_CODE_INVALID"}"#)))

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .failed(.rejected(ServerRejection(
            status: 400, body: #"{"code":"EXCHANGE_CODE_INVALID"}"#, retryAfter: nil
        ))))
        XCTAssertNil(store.current)
    }

    func test_logIn_noNetworkAfterReturn_returnsUnreachable() async throws {
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.networkFailure)

        let outcome = await login.logIn(with: .google, language: "ja")

        XCTAssertEqual(outcome, .failed(.unreachable))
    }

    func test_logIn_answerWithoutTokens_returnsUnexpectedAnswer() async throws {
        let brokenAnswers = [#"{"token":"access-1"}"#, #"{"linkConfirmationRequired":true}"#, "<html></html>"]
        for body in brokenAnswers {
            let login = try makeLogin()
            page.prepare(.returned(returnedURL))
            await server.prepare(.response(.json(200, body)))

            let outcome = await login.logIn(with: .google, language: "ja")

            XCTAssertEqual(outcome, .failed(.unexpectedAnswer), body)
        }
        XCTAssertNil(store.current)
    }

    func test_logIn_tooSlow_returnsIncompleteWithoutSendingCode() async throws {
        // Given: ログインの画面を開いてから、10分たって戻ってきた
        let login = try makeLogin()
        page.prepare(.returned(returnedURL), beforeReturning: { [clock] in clock.advance(by: 600) })

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .incomplete)
        let requests = await server.requests
        XCTAssertTrue(requests.isEmpty)
        XCTAssertNil(pendingStore.current)
    }

    func test_logIn_justInTime_succeeds() async throws {
        let login = try makeLogin()
        page.prepare(.returned(returnedURL), beforeReturning: { [clock] in clock.advance(by: 599) })
        await server.prepare(.response(loggedInAnswer))

        let outcome = await login.logIn(with: .google, language: "ja")

        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
    }

    func test_logIn_storeUnwritable_stillSucceeds() async throws {
        // Given: 合言葉を保管場所に書けなくても、アプリが動いている間は覚えている
        let login = try makeLogin()
        pendingStore.breakDown()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(loggedInAnswer))

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
    }

    func test_logIn_calledTwice_makesNewVerifierEachTime() async throws {
        // Given
        let login = try makeLogin()

        // When
        _ = await login.logIn(with: .google, language: "ja")
        let first = try openedQuery()["code_challenge"]
        _ = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertNotEqual(first, try openedQuery()["code_challenge"])
    }

    func test_logIn_calledWhilePageIsOpen_doesNotBreakFirstLogin() async throws {
        // Given: ログインの画面を出している間に、もう一度始めようとする
        let login = try makeLogin()
        page.prepare(.returned(returnedURL), beforeReturning: {
            let second = await login.logIn(with: .line, language: "ja")
            XCTAssertEqual(second, .incomplete)
        })
        await server.prepare(.response(loggedInAnswer))

        // When
        let first = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(first, .loggedIn(accessToken: "access-1"))
        XCTAssertEqual(page.openedURLs.count, 1)
        let body = try await sentJSON()
        XCTAssertEqual(PKCE(verifier: body["codeVerifier"] ?? "").challenge, try openedQuery()["code_challenge"])
    }

    // MARK: - 戻り先の URL を、あとから受け取ったとき

    func test_finish_whileLoginPageIsOpen_isIgnoredAndLoginContinues() async throws {
        // Given: ログインの画面を出している間に、ほかの人が作ったリンクを開かされる
        let login = try makeLogin()
        let strangeURL = try XCTUnwrap(URL(string: "https://photlas.jp/app/auth/callback?code=strange"))
        page.prepare(.returned(returnedURL), beforeReturning: {
            let byLink = await login.finish(returnedURL: strangeURL)
            XCTAssertEqual(byLink, .ignored)
        })
        await server.prepare(.response(loggedInAnswer))

        // When
        let outcome = await login.logIn(with: .google, language: "ja")

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
        let requests = await server.requests
        XCTAssertEqual(requests.count, 1)
        let body = try await sentJSON()
        XCTAssertEqual(body["code"], "code-1")
    }

    func test_finish_sameURLAsLoginPageReturned_isIgnored() async throws {
        // Given: OS が、ログインの画面で受け取った URL を、リンクとしても渡してくる
        let login = try makeLogin()
        page.prepare(.returned(returnedURL))
        await server.prepare(.response(loggedInAnswer))
        _ = await login.logIn(with: .google, language: "ja")

        // When
        let byLink = await login.finish(returnedURL: returnedURL)

        // Then: ログインできているのに「完了できませんでした」と出さない
        XCTAssertEqual(byLink, .ignored)
        XCTAssertEqual(store.current?.refreshToken, "refresh-1")
        let requests = await server.requests
        XCTAssertEqual(requests.count, 1)
    }

    func test_finish_brokenURL_keepsLoginInProgress() async throws {
        // Given
        pendingStore.put(PendingLogin(codeVerifier: "saved-verifier", startedAt: clock.now))
        await server.prepare(.response(loggedInAnswer))
        let login = try makeLogin()

        // When: 形の崩れたリンクのあとに、本物の戻り先が届く
        let broken = await login.finish(returnedURL: try XCTUnwrap(URL(string: "https://photlas.jp/app/auth/callback")))
        let genuine = await login.finish(returnedURL: returnedURL)

        // Then
        XCTAssertEqual(broken, .incomplete)
        XCTAssertEqual(genuine, .loggedIn(accessToken: "access-1"))
    }

    func test_finish_afterRestart_usesSavedVerifier() async throws {
        // Given: ログインの画面を出している間に、アプリが閉じられた
        pendingStore.put(PendingLogin(codeVerifier: "saved-verifier", startedAt: clock.now))
        clock.advance(by: 60)
        await server.prepare(.response(loggedInAnswer))

        // When
        let outcome = await try makeLogin().finish(returnedURL: returnedURL)

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
        let body = try await sentJSON()
        XCTAssertEqual(body["codeVerifier"], "saved-verifier")
    }

    func test_finish_loginNotStartedHere_isNotAccepted() async throws {
        // Given: ほかの人が作ったリンクで、その人のアカウントにログインさせられるのを防ぐ
        let login = try makeLogin()

        // When
        let withCode = await login.finish(returnedURL: returnedURL)
        let withError = await login.finish(
            returnedURL: try XCTUnwrap(URL(string: "https://photlas.jp/app/auth/callback?error=USER_SUSPENDED"))
        )

        // Then
        XCTAssertEqual(withCode, .incomplete)
        XCTAssertEqual(withError, .incomplete)
        let requests = await server.requests
        XCTAssertTrue(requests.isEmpty)
    }

    func test_finish_twice_secondIsNotAccepted() async throws {
        // Given
        pendingStore.put(PendingLogin(codeVerifier: "saved-verifier", startedAt: clock.now))
        await server.prepare(.response(loggedInAnswer), .response(loggedInAnswer))
        let login = try makeLogin()

        // When
        _ = await login.finish(returnedURL: returnedURL)
        let second = await login.finish(returnedURL: returnedURL)

        // Then
        XCTAssertEqual(second, .incomplete)
    }

    func test_finish_codeRejected_usesUpVerifier() async throws {
        // Given: アプリが閉じられたあと、ほかの人が作ったコード付きのリンクを開かされる
        pendingStore.put(PendingLogin(codeVerifier: "saved-verifier", startedAt: clock.now))
        await server.prepare(.response(.json(400, #"{"code":"EXCHANGE_CODE_INVALID"}"#)))

        // When
        let outcome = await try makeLogin().finish(returnedURL: returnedURL)

        // Then: ログインはできない。合言葉は1回しか使えない決まりなので、本人もやり直しになる
        XCTAssertEqual(outcome, .failed(.rejected(ServerRejection(
            status: 400, body: #"{"code":"EXCHANGE_CODE_INVALID"}"#, retryAfter: nil
        ))))
        XCTAssertNil(store.current)
        XCTAssertNil(pendingStore.current)
    }

    func test_finish_clockMovedBack_isNotAccepted() async throws {
        // Given: 端末の時計を戻しても、期限を延ばせない
        pendingStore.put(PendingLogin(codeVerifier: "saved-verifier", startedAt: clock.now))
        clock.advance(by: -3600)

        let outcome = await try makeLogin().finish(returnedURL: returnedURL)

        XCTAssertEqual(outcome, .incomplete)
    }

    // MARK: - Apple

    func test_logInWithApple_succeeded_sendsCredentialWithOriginalNonce() async throws {
        // Given
        let login = try makeLogin()
        appleID.prepare(.credential(AppleCredential(identityToken: "identity-1", authorizationCode: "code-1")))
        await server.prepare(.response(loggedInAnswer))

        // When
        let outcome = await login.logInWithApple(language: "ko")

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
        XCTAssertEqual(store.current?.refreshToken, "refresh-1")
        let requests = await server.requests
        XCTAssertEqual(requests.map(\.url.absoluteString), ["https://photlas.jp/api/v1/auth/apple"])

        var body = try await sentJSON()
        let nonce = try XCTUnwrap(body.removeValue(forKey: "nonce"))
        XCTAssertEqual(body, [
            "identityToken": "identity-1", "authorizationCode": "code-1", "clientType": "APP", "language": "ko"
        ])
        // Apple には、元の値ではなく SHA-256（16進の小文字）を渡す
        let hashed = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(appleID.hashedNonces, [hashed])
    }

    func test_logInWithApple_closedByUser_returnsCancelled() async throws {
        let login = try makeLogin()
        appleID.prepare(.cancelled)

        let outcome = await login.logInWithApple(language: "ja")

        XCTAssertEqual(outcome, .cancelled)
    }

    func test_logInWithApple_appleFailed_returnsIncomplete() async throws {
        let login = try makeLogin()
        appleID.prepare(.failed)

        let outcome = await login.logInWithApple(language: "ja")

        XCTAssertEqual(outcome, .incomplete)
    }

    func test_logInWithApple_accountAlreadyExists_returnsLinkRequest() async throws {
        let login = try makeLogin()
        appleID.prepare(.credential(AppleCredential(identityToken: "identity-1", authorizationCode: "code-1")))
        await server.prepare(.response(.json(200, """
            {"linkConfirmationRequired":true,"linkConfirmationToken":"link-1","provider":"APPLE"}
            """)))

        let outcome = await login.logInWithApple(language: "ja")

        XCTAssertEqual(outcome, .linkRequired(LinkRequest(confirmationToken: "link-1", provider: "APPLE")))
    }

    // MARK: - 連携の確認

    func test_confirmLink_succeeded_logsInFromApp() async throws {
        // Given
        let login = try makeLogin()
        await server.prepare(.response(.json(200, """
            {"email":"taro@example.com","token":"access-1","refreshToken":"refresh-1"}
            """)))

        // When
        let outcome = await login.confirmLink(token: "link-1")

        // Then
        XCTAssertEqual(outcome, .loggedIn(accessToken: "access-1"))
        XCTAssertEqual(store.current?.refreshToken, "refresh-1")
        let requests = await server.requests
        let body = try await sentJSON()
        XCTAssertEqual(requests.first?.url.absoluteString, "https://photlas.jp/api/v1/auth/oauth2/confirm-link")
        XCTAssertEqual(body, ["token": "link-1", "clientType": "APP"])
    }

    // MARK: - ログインしたあと

    func test_restore_closedBeforeUserWasSaved_returnsEmptyUser() async throws {
        // Given: ログインできた直後、ユーザー情報を入れる前にアプリが閉じられた
        page.prepare(.returned(returnedURL))
        await server.prepare(
            .response(loggedInAnswer), .response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#))
        )
        _ = await try makeLogin().logIn(with: .google, language: "ja")

        // When
        let restored = await try makeSession().restore()

        // Then: 画面側は、ユーザーが分からないログインを続けず、ログインし直しにする
        XCTAssertEqual(restored?.userJSON, "{}")
    }
}
