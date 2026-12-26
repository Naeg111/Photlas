import XCTest
@testable import PhotlasAuthCore

/// Spec#163: ログイン・取り直し・ログアウトのテスト
final class AuthSessionTests: XCTestCase {
    private let server = FakeServer()
    private let marker = FakeInstallMarker(isMarked: true)
    private let saveFailures = CallCounter()
    private let endedLogins = EndedLogins()

    private let saved = StoredSession(
        refreshToken: "refresh-1",
        accessToken: "access-1",
        userJSON: #"{"userId":1}"#
    )

    private func makeSession(store: FakeSessionStore, marker: FakeInstallMarker? = nil) throws -> AuthSession {
        let endpoint = try XCTUnwrap(APIEndpoint("https://photlas.jp", allowsLocalHTTP: false))
        return AuthSession(
            api: AuthAPI(endpoint: endpoint, http: server),
            store: store,
            installMarker: marker ?? self.marker,
            onSaveFailure: { [saveFailures] in saveFailures.increment() },
            willEndLogin: { [endedLogins] in endedLogins.append($0, whileSaved: store.current) }
        )
    }

    private func sentJSON(at index: Int = 0) async throws -> [String: String] {
        let requests = await server.requests
        let body = try XCTUnwrap(requests[index].body)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
    }

    // MARK: - ログイン

    func test_login_correctPassword_returnsUserAndKeepsRefreshTokenInside() async throws {
        // Given
        let store = FakeSessionStore()
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(200, #"{"user":{"id":7},"token":"access-1","refreshToken":"refresh-1"}"#)))

        // When
        let result = await session.login(email: "taro@example.com", password: "Password1")

        // Then
        guard case .success(let login) = result else { return XCTFail("ログインできるはず: \(result)") }
        XCTAssertEqual(login.accessToken, "access-1")
        XCTAssertEqual(login.userJSON, #"{"id":7}"#)
        XCTAssertEqual(store.current?.refreshToken, "refresh-1")
    }

    func test_login_always_sendsClientTypeApp() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore())

        // When
        _ = await session.login(email: "taro@example.com", password: "Password1")

        // Then
        let requests = await server.requests
        let body = try await sentJSON()
        XCTAssertEqual(requests.first?.url.absoluteString, "https://photlas.jp/api/v1/auth/login")
        XCTAssertEqual(body, ["email": "taro@example.com", "password": "Password1", "clientType": "APP"])
    }

    func test_login_wrongPassword_returnsServerAnswerAndSavesNothing() async throws {
        // Given
        let store = FakeSessionStore()
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(401, #"{"code":"INVALID_CREDENTIALS"}"#)))

        // When
        let result = await session.login(email: "taro@example.com", password: "wrong")

        // Then
        XCTAssertEqual(result, .failure(.rejected(ServerRejection(
            status: 401, body: #"{"code":"INVALID_CREDENTIALS"}"#, retryAfter: nil
        ))))
        XCTAssertNil(store.current)
    }

    func test_login_tooManyRequests_returnsRetryAfter() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore())
        await server.prepare(.response(.json(429, "{}", retryAfter: "30")))

        // When
        let result = await session.login(email: "taro@example.com", password: "Password1")

        // Then
        XCTAssertEqual(result, .failure(.rejected(ServerRejection(status: 429, body: "{}", retryAfter: "30"))))
    }

    func test_login_noNetwork_returnsUnreachable() async throws {
        let session = try makeSession(store: FakeSessionStore())
        await server.prepare(.networkFailure)

        let result = await session.login(email: "taro@example.com", password: "Password1")

        XCTAssertEqual(result, .failure(.unreachable))
    }

    func test_login_answerWithoutRefreshToken_returnsUnexpectedAnswer() async throws {
        // Given: 更新用トークンがないと、1時間後に使えなくなる
        let store = FakeSessionStore()
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(200, #"{"user":{"id":7},"token":"access-1"}"#)))

        // When
        let result = await session.login(email: "taro@example.com", password: "Password1")

        // Then
        XCTAssertEqual(result, .failure(.unexpectedAnswer))
        XCTAssertNil(store.current)
    }

    func test_login_storeUnwritable_isUsableUntilAppCloses() async throws {
        // Given
        let store = FakeSessionStore()
        let session = try makeSession(store: store)
        store.breakDown()
        await server.prepare(
            .response(.json(200, #"{"user":{"id":7},"token":"access-1","refreshToken":"refresh-1"}"#)),
            .response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#))
        )

        // When: 保存できなくてもログインは成功させ、1時間後の取り直しもできる
        let login = await session.login(email: "taro@example.com", password: "Password1")
        let renewal = await session.renew()

        // Then
        XCTAssertEqual(login, .success(LoginResult(accessToken: "access-1", userJSON: #"{"id":7}"#)))
        XCTAssertEqual(renewal, .renewed(accessToken: "access-2"))
        XCTAssertNil(store.current)
        // 続けて2回失敗しても、知らせるのは1回だけ
        XCTAssertEqual(saveFailures.count, 1)
    }

    // MARK: - 取り直し

    func test_renew_validToken_replacesBothTokensAndKeepsUser() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#)))

        // When
        let result = await session.renew()

        // Then
        let body = try await sentJSON()
        XCTAssertEqual(result, .renewed(accessToken: "access-2"))
        XCTAssertEqual(body, ["refreshToken": "refresh-1"])
        XCTAssertEqual(store.current, StoredSession(
            refreshToken: "refresh-2", accessToken: "access-2", userJSON: saved.userJSON
        ))
        XCTAssertEqual(saveFailures.count, 0)
    }

    func test_renew_calledTwiceAtOnce_sendsOneRequest() async throws {
        // Given: 2回送ると、2回目は取り替え済みのトークンになる
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#)))
        await server.holdNext()

        // When
        async let first = session.renew()
        await server.waitUntilRequested(count: 1)
        async let second = session.renew()
        await Task.yield()
        await server.release()
        let results = await [first, second]

        // Then
        let requests = await server.requests
        XCTAssertEqual(results, [.renewed(accessToken: "access-2"), .renewed(accessToken: "access-2")])
        XCTAssertEqual(requests.count, 1)
    }

    func test_renew_refusedWithInvalidCode_clearsSession() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(401, #"{"code":"REFRESH_TOKEN_INVALID"}"#)))

        // When
        let result = await session.renew()

        // Then
        XCTAssertEqual(result, .invalid)
        XCTAssertNil(store.current)
    }

    func test_renew_temporaryTrouble_keepsSession() async throws {
        // 電波なし・混雑・故障・メンテナンス・専用のコードのない 401 では、ログインを保つ
        let troubles: [(FakeServer.Answer, String?)] = [
            (.networkFailure, nil),
            (.response(.json(429, #"{"code":"RATE_LIMIT_EXCEEDED"}"#)), "RATE_LIMIT_EXCEEDED"),
            (.response(.json(500, "<html>")), nil),
            (.response(.json(503, #"{"code":"MAINTENANCE"}"#)), "MAINTENANCE"),
            (.response(.json(401, "{}")), nil),
            (.response(.json(200, "{}")), nil)
        ]
        for (answer, code) in troubles {
            // Given
            let store = FakeSessionStore(session: saved)
            let session = try makeSession(store: store)
            await server.prepare(answer)

            // When
            let result = await session.renew()

            // Then
            XCTAssertEqual(result, .unavailable(code: code))
            XCTAssertEqual(store.current, saved)
        }
    }

    func test_renew_notLoggedIn_returnsInvalidWithoutRequest() async throws {
        let session = try makeSession(store: FakeSessionStore())

        let result = await session.renew()

        let requests = await server.requests
        XCTAssertEqual(result, .invalid)
        XCTAssertTrue(requests.isEmpty)
    }

    func test_renew_storeUnreadable_keepsLogin() async throws {
        // Given: 端末を再起動した直後など、キーチェーンをまだ読めないとき
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        store.breakDown()

        // When
        let result = await session.renew()

        // Then
        XCTAssertEqual(result, .unavailable(code: nil))
        XCTAssertEqual(store.current, saved)
    }

    func test_renew_logoutWhileWaiting_doesNotBringSessionBack() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(.response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#)))
        await server.holdNext()

        // When: 取り直しの答えが届く前にログアウトする
        async let renewal = session.renew()
        await server.waitUntilRequested(count: 1)
        async let logout: Void = session.logout()
        while store.current != nil { await Task.yield() }
        await server.release()
        let result = await renewal
        await logout

        // Then
        XCTAssertEqual(result, .invalid)
        XCTAssertNil(store.current)
    }

    func test_renew_anotherLoginWhileWaiting_keepsNewLogin() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(
            .response(.json(401, #"{"code":"REFRESH_TOKEN_INVALID"}"#)),
            .response(.json(200, #"{"user":{"id":8},"token":"access-9","refreshToken":"refresh-9"}"#))
        )
        await server.holdNext()

        // When: 前のログインの取り直しを待つ間に、別の人がログインする
        async let renewal = session.renew()
        await server.waitUntilRequested(count: 1)
        _ = await session.login(email: "jiro@example.com", password: "Password1")
        await server.release()
        let result = await renewal

        // Then: 新しい人の通行証を、前の人の取り直しの答えとして渡さない
        XCTAssertEqual(result, .invalid)
        XCTAssertEqual(store.current?.refreshToken, "refresh-9")
    }

    // MARK: - 起動したとき

    func test_restore_validToken_returnsUserWithNewToken() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.response(.json(200, #"{"token":"access-2","refreshToken":"refresh-2"}"#)))

        // When
        let restored = await session.restore()

        // Then
        XCTAssertEqual(restored, RestoredLogin(accessToken: "access-2", userJSON: saved.userJSON, isRenewed: true, code: nil))
    }

    func test_restore_noNetwork_returnsUserWithLastToken() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.networkFailure)

        // When
        let restored = await session.restore()

        // Then
        XCTAssertEqual(restored, RestoredLogin(accessToken: "access-1", userJSON: saved.userJSON, isRenewed: false, code: nil))
    }

    func test_restore_invalidToken_returnsNil() async throws {
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.response(.json(401, #"{"code":"REFRESH_TOKEN_INVALID"}"#)))

        let restored = await session.restore()

        XCTAssertNil(restored)
    }

    func test_restore_firstLaunchAfterReinstall_forgetsPreviousLogin() async throws {
        // Given: iOS は、アプリを消してもキーチェーンの中身が残る
        let store = FakeSessionStore(session: saved)
        let marker = FakeInstallMarker(isMarked: false)
        let session = try makeSession(store: store, marker: marker)

        // When
        let restored = await session.restore()

        // Then
        let requests = await server.requests
        XCTAssertNil(restored)
        XCTAssertNil(store.current)
        XCTAssertTrue(marker.hasMark)
        XCTAssertTrue(requests.isEmpty)
    }

    func test_restore_storeUnreadable_doesNotDeleteLogin() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        store.breakDown()

        // When
        let restored = await session.restore()

        // Then
        XCTAssertNil(restored)
        XCTAssertEqual(store.current, saved)
    }

    func test_login_beforeInstallMark_isKeptOnNextLaunch() async throws {
        // Given: 最初の起動で、入れ直しの確認が済まないままログインした
        let store = FakeSessionStore()
        let marker = FakeInstallMarker(isMarked: false)
        await server.prepare(.response(.json(200, #"{"user":{"id":7},"token":"access-1","refreshToken":"refresh-1"}"#)))
        _ = await (try makeSession(store: store, marker: marker)).login(email: "a@example.com", password: "Password1")

        // When: 次に起動する
        let restored = await (try makeSession(store: store, marker: marker)).restore()

        // Then
        XCTAssertNotNil(restored)
    }

    // MARK: - ユーザー情報

    func test_saveUser_loggedIn_isReturnedOnNextLaunch() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)

        // When
        await session.saveUser(json: #"{"userId":1,"username":"hanako"}"#)

        // Then
        XCTAssertEqual(store.current?.userJSON, #"{"userId":1,"username":"hanako"}"#)
        XCTAssertEqual(store.current?.refreshToken, "refresh-1")
    }

    func test_saveUser_notLoggedIn_savesNothing() async throws {
        let store = FakeSessionStore()
        let session = try makeSession(store: store)

        await session.saveUser(json: #"{"userId":1}"#)

        XCTAssertNil(store.current)
    }

    func test_saveUser_tooLong_isIgnored() async throws {
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)

        await session.saveUser(json: String(repeating: "a", count: AuthSession.maxUserJSONBytes + 1))

        XCTAssertEqual(store.current, saved)
    }

    func test_saveUser_tooManyBytes_isIgnored() async throws {
        // Given: 文字数は上限の半分でも、日本語は1文字が3バイトなので上限を超える
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        let json = String(repeating: "あ", count: AuthSession.maxUserJSONBytes / 2)

        // When
        await session.saveUser(json: json)

        // Then
        XCTAssertEqual(store.current, saved)
    }

    // MARK: - ログアウト

    func test_logout_loggedIn_clearsStoreAndTellsServer() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(.response(HTTPResponse(status: 204, body: Data(), retryAfter: nil)))

        // When
        await session.logout()

        // Then
        let requests = await server.requests
        let body = try await sentJSON()
        XCTAssertNil(store.current)
        XCTAssertEqual(requests.first?.url.absoluteString, "https://photlas.jp/api/v1/auth/logout")
        XCTAssertEqual(body, ["refreshToken": "refresh-1"])
    }

    func test_logout_noNetwork_stillClearsStore() async throws {
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        await server.prepare(.networkFailure)

        await session.logout()

        XCTAssertNil(store.current)
    }

    func test_logout_storeUndeletable_doesNotComeBackInThisLaunch() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        let session = try makeSession(store: store)
        store.breakDown([.clear])

        // When
        await session.logout()
        await session.saveUser(json: #"{"userId":1}"#)
        let renewal = await session.renew()

        // Then: 消し損ねた中身を読み直して、取り直しを送らない
        let requests = await server.requests
        XCTAssertEqual(renewal, .invalid)
        XCTAssertEqual(requests.map(\.url.lastPathComponent), ["logout"])
    }

    func test_logout_storeUndeletable_isClearedOnNextLaunch() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        store.breakDown([.clear])
        await (try makeSession(store: store)).logout()

        // When: まだ消せないまま起動し、そのあと消せるようになってから起動する
        let restoredWhileBroken = await (try makeSession(store: store)).restore()
        store.repair()
        let restored = await (try makeSession(store: store)).restore()

        // Then
        XCTAssertNil(restoredWhileBroken)
        XCTAssertNil(restored)
        XCTAssertNil(store.current)
    }

    func test_login_afterUndeletableLogout_isKeptOnNextLaunch() async throws {
        // Given
        let store = FakeSessionStore(session: saved)
        store.breakDown([.clear])
        let session = try makeSession(store: store)
        await server.prepare(
            .networkFailure,
            .response(.json(200, #"{"user":{"id":8},"token":"access-9","refreshToken":"refresh-9"}"#))
        )
        await session.logout()

        // When
        _ = await session.login(email: "jiro@example.com", password: "Password1")
        let restored = await (try makeSession(store: store)).restore()

        // Then
        XCTAssertEqual(restored?.userJSON, #"{"id":8}"#)
    }

    func test_login_storeUnchangeable_doesNotBringPreviousLoginBackOnNextLaunch() async throws {
        // Given: 前の人のログインが残ったまま、消すことも上書きもできない
        let store = FakeSessionStore(session: saved)
        store.breakDown([.save, .clear])
        await server.prepare(.response(.json(200, #"{"user":{"id":8},"token":"access-9","refreshToken":"refresh-9"}"#)))
        _ = await (try makeSession(store: store)).login(email: "jiro@example.com", password: "Password1")

        // When
        let restored = await (try makeSession(store: store)).restore()

        // Then
        XCTAssertNil(restored)
    }

    func test_logout_notLoggedIn_sendsNothing() async throws {
        let session = try makeSession(store: FakeSessionStore())

        await session.logout()

        let requests = await server.requests
        XCTAssertTrue(requests.isEmpty)
    }

    // MARK: - ログインが終わる前の知らせ（Spec#164）

    func test_logout_always_tellsBeforeErasingLogin() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore(session: saved))

        // When
        await session.logout()

        // Then: 位置の記録を、ログインの情報より先に消せるように
        XCTAssertEqual(endedLogins.all, [.init(end: .byUser, saved: saved)])
    }

    func test_logout_forcedByPasswordOrEmailChange_tellsExpired() async throws {
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await session.logout(as: .expired)
        XCTAssertEqual(endedLogins.all.map(\.end), [.expired])
    }

    func test_renew_refreshTokenInvalid_tellsExpiredBeforeErasingLogin() async throws {
        // Given
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.response(.json(401, #"{"code":"REFRESH_TOKEN_INVALID"}"#)))

        // When
        _ = await session.renew()

        // Then
        XCTAssertEqual(endedLogins.all, [.init(end: .expired, saved: saved)])
    }

    func test_renew_unavailable_tellsNothing() async throws {
        let session = try makeSession(store: FakeSessionStore(session: saved))
        await server.prepare(.networkFailure)
        _ = await session.renew()
        XCTAssertEqual(endedLogins.all, [])
    }
}
