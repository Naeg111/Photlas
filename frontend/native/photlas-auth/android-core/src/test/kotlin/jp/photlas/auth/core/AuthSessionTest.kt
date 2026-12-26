package jp.photlas.auth.core

import java.nio.file.Path
import jp.photlas.auth.core.FakeStore.Operation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.io.TempDir

/** Spec#163: ログイン・取り直し・ログアウトのテスト */
@OptIn(ExperimentalCoroutinesApi::class)
class AuthSessionTest {
    private val server = FakeServer()
    private var saveFailures = 0

    /** ログインが終わる知らせと、そのときに保管場所に残っていた中身 */
    private val endedLogins = mutableListOf<Pair<LoginEnd, StoredSession?>>()

    private val saved = StoredSession(refreshToken = "refresh-1", accessToken = "access-1", userJson = """{"userId":1}""")
    private val loginAnswer = jsonResponse(200, """{"user":{"id":7},"token":"access-1","refreshToken":"refresh-1"}""")
    private val otherLoginAnswer = jsonResponse(200, """{"user":{"id":8},"token":"access-9","refreshToken":"refresh-9"}""")
    private val renewedAnswer = jsonResponse(200, """{"token":"access-2","refreshToken":"refresh-2"}""")
    private val invalidAnswer = jsonResponse(401, """{"code":"REFRESH_TOKEN_INVALID"}""")

    private fun TestScope.makeSession(
        store: SecureStore<StoredSession>,
        marker: FakeInstallMarker = FakeInstallMarker(hasMark = true),
    ): AuthSession {
        val endpoint = checkNotNull(ApiEndpoint.create("https://photlas.jp", allowsLocalHttp = false))
        return AuthSession(
            api = AuthApi(endpoint, server),
            store = store,
            installMarker = marker,
            dispatcher = StandardTestDispatcher(testScheduler),
            onSaveFailure = { saveFailures += 1 },
            willEndLogin = { endedLogins += it to runCatching { store.load() }.getOrNull() },
        )
    }

    // ログイン

    @Test
    fun login_correctPassword_returnsUserAndKeepsRefreshTokenInside() = runTest {
        // Given
        val store = FakeStore<StoredSession>()
        server.prepare(loginAnswer)

        // When
        val result = makeSession(store).login("taro@example.com", "Password1")

        // Then
        assertEquals(AuthResult.Success(LoginResult(accessToken = "access-1", userJson = """{"id":7}""")), result)
        assertEquals("refresh-1", store.current?.refreshToken)
    }

    @Test
    fun login_always_sendsClientTypeApp() = runTest {
        makeSession(FakeStore()).login("taro@example.com", "Password1")

        val request = server.requests.single()
        assertEquals("https://photlas.jp/api/v1/auth/login", request.url.toString())
        assertEquals(
            mapOf("email" to "taro@example.com", "password" to "Password1", "clientType" to "APP"), request.sentJson(),
        )
    }

    @Test
    fun login_refused_returnsServerAnswerAndSavesNothing() = runTest {
        // Given
        val store = FakeStore<StoredSession>()
        server.prepare(jsonResponse(429, """{"code":"RATE_LIMIT_EXCEEDED"}""", retryAfter = "30"))

        // When
        val result = makeSession(store).login("taro@example.com", "Password1")

        // Then
        val expected = AuthFailure.Rejected(status = 429, body = """{"code":"RATE_LIMIT_EXCEEDED"}""", retryAfter = "30")
        assertEquals(AuthResult.Failure(expected), result)
        assertNull(store.current)
    }

    @Test
    fun login_noNetwork_returnsUnreachable() = runTest {
        server.prepare(null)

        val result = makeSession(FakeStore()).login("taro@example.com", "Password1")

        assertEquals(AuthResult.Failure(AuthFailure.Unreachable), result)
    }

    @Test
    fun login_brokenAnswer_returnsUnexpectedAnswer() = runTest {
        // 更新用トークンがないと、1時間後に使えなくなる
        val store = FakeStore<StoredSession>()
        for (body in listOf("""{"user":{"id":7},"token":"access-1"}""", "<html></html>", "[]", "")) {
            server.prepare(jsonResponse(200, body))

            val result = makeSession(store).login("taro@example.com", "Password1")

            assertEquals(AuthResult.Failure(AuthFailure.UnexpectedAnswer), result, body)
        }
        assertNull(store.current)
    }

    @Test
    fun login_storeUnwritable_isUsableUntilAppCloses() = runTest {
        // Given
        val store = FakeStore<StoredSession>().apply { breakDown(Operation.LOAD, Operation.SAVE) }
        val session = makeSession(store)
        server.prepare(loginAnswer, renewedAnswer)

        // When: 保存できなくてもログインは成功させ、1時間後の取り直しもできる
        val login = session.login("taro@example.com", "Password1")
        val renewal = session.renew()

        // Then
        assertEquals(AuthResult.Success(LoginResult("access-1", """{"id":7}""")), login)
        assertEquals(RenewalOutcome.Renewed("access-2"), renewal)
        assertNull(store.current)
        // 続けて2回失敗しても、知らせるのは1回だけ
        assertEquals(1, saveFailures)
    }

    // 取り直し

    @Test
    fun renew_validToken_replacesBothTokensAndKeepsUser() = runTest {
        // Given
        val store = FakeStore(saved)
        server.prepare(renewedAnswer)

        // When
        val result = makeSession(store).renew()

        // Then
        assertEquals(RenewalOutcome.Renewed("access-2"), result)
        assertEquals(mapOf("refreshToken" to "refresh-1"), server.requests.single().sentJson())
        assertEquals(StoredSession("refresh-2", "access-2", saved.userJson), store.current)
        assertEquals(0, saveFailures)
    }

    @Test
    fun renew_calledTwiceAtOnce_sendsOneRequest() = runTest {
        // Given: 2回送ると、2回目は取り替え済みのトークンになる
        val session = makeSession(FakeStore(saved))
        server.prepare(renewedAnswer)
        server.holdNext()

        // When
        val first = async { session.renew() }
        val second = async { session.renew() }
        runCurrent()
        server.release()

        // Then
        assertEquals(RenewalOutcome.Renewed("access-2"), first.await())
        assertEquals(RenewalOutcome.Renewed("access-2"), second.await())
        assertEquals(1, server.requests.size)
    }

    @Test
    fun renew_calledAgainAfterFinished_sendsNewRequest() = runTest {
        val session = makeSession(FakeStore(saved))
        server.prepare(renewedAnswer, jsonResponse(200, """{"token":"access-3","refreshToken":"refresh-3"}"""))

        session.renew()
        val second = session.renew()

        assertEquals(RenewalOutcome.Renewed("access-3"), second)
        assertEquals("refresh-2", server.requests.last().sentJson()["refreshToken"])
    }

    @Test
    fun renew_callerGoneWhileWaiting_stillSavesNewTokens() = runTest {
        // Given: 画面が作り直されて、待っている側がいなくなる
        val store = FakeStore(saved)
        val session = makeSession(store)
        server.prepare(renewedAnswer, jsonResponse(200, """{"token":"access-3","refreshToken":"refresh-3"}"""))
        server.holdNext()
        val caller = launch { session.renew() }
        runCurrent()

        // When
        caller.cancelAndJoin()
        server.release()
        runCurrent()

        // Then: 取り替えたトークンを受け取り損ねない。次の取り直しも、前の答えを使い回さずにできる
        assertEquals("refresh-2", store.current?.refreshToken)
        assertEquals(RenewalOutcome.Renewed("access-3"), session.renew())
    }

    @Test
    fun renew_refusedWithInvalidCode_clearsSession() = runTest {
        val store = FakeStore(saved)
        server.prepare(invalidAnswer)

        val result = makeSession(store).renew()

        assertEquals(RenewalOutcome.Invalid, result)
        assertNull(store.current)
    }

    @Test
    fun renew_temporaryTrouble_keepsSession() = runTest {
        // 電波なし・混雑・故障・メンテナンス・専用のコードのない 401 では、ログインを保つ
        val troubles = listOf(
            null to null,
            jsonResponse(429, """{"code":"RATE_LIMIT_EXCEEDED"}""") to "RATE_LIMIT_EXCEEDED",
            jsonResponse(500, "<html>") to null,
            jsonResponse(503, """{"code":"MAINTENANCE"}""") to "MAINTENANCE",
            jsonResponse(401, "{}") to null,
            jsonResponse(200, "{}") to null,
        )
        for ((answer, code) in troubles) {
            val store = FakeStore(saved)
            server.prepare(answer)

            val result = makeSession(store).renew()

            assertEquals(RenewalOutcome.Unavailable(code), result)
            assertEquals(saved, store.current)
        }
    }

    @Test
    fun renew_notLoggedIn_returnsInvalidWithoutRequest() = runTest {
        val result = makeSession(FakeStore()).renew()

        assertEquals(RenewalOutcome.Invalid, result)
        assertTrue(server.requests.isEmpty())
    }

    @Test
    fun renew_storeUnreadable_keepsLogin() = runTest {
        val store = FakeStore(saved).apply { breakDown(Operation.LOAD, Operation.SAVE) }

        val result = makeSession(store).renew()

        assertEquals(RenewalOutcome.Unavailable(code = null), result)
        assertEquals(saved, store.current)
    }

    @Test
    fun renew_logoutWhileWaiting_doesNotBringSessionBack() = runTest {
        // Given
        val store = FakeStore(saved)
        val session = makeSession(store)
        server.prepare(renewedAnswer)
        server.holdNext()

        // When: 取り直しの答えが届く前にログアウトする
        val renewal = async { session.renew() }
        runCurrent()
        session.logout(LoginEnd.BY_USER)
        server.release()

        // Then
        assertEquals(RenewalOutcome.Invalid, renewal.await())
        assertNull(store.current)
    }

    @Test
    fun renew_anotherLoginWhileWaiting_keepsNewLogin() = runTest {
        // Given
        val store = FakeStore(saved)
        val session = makeSession(store)
        server.prepare(invalidAnswer, otherLoginAnswer)
        server.holdNext()

        // When: 前のログインの取り直しを待つ間に、別の人がログインする
        val renewal = async { session.renew() }
        runCurrent()
        session.login("jiro@example.com", "Password1")
        server.release()

        // Then: 新しい人の通行証を、前の人の取り直しの答えとして渡さない
        assertEquals(RenewalOutcome.Invalid, renewal.await())
        assertEquals("refresh-9", store.current?.refreshToken)
    }

    // 起動したとき

    @Test
    fun restore_validToken_returnsUserWithNewToken() = runTest {
        server.prepare(renewedAnswer)

        val restored = makeSession(FakeStore(saved)).restore()

        assertEquals(RestoredLogin("access-2", saved.userJson, isRenewed = true, code = null), restored)
    }

    @Test
    fun restore_noNetwork_returnsUserWithLastToken() = runTest {
        server.prepare(null)

        val restored = makeSession(FakeStore(saved)).restore()

        assertEquals(RestoredLogin("access-1", saved.userJson, isRenewed = false, code = null), restored)
    }

    @Test
    fun restore_invalidToken_returnsNull() = runTest {
        server.prepare(invalidAnswer)

        assertNull(makeSession(FakeStore(saved)).restore())
    }

    @Test
    fun restore_firstLaunchAfterInstall_forgetsPreviousLogin() = runTest {
        // Given: 目印がないのに、ログインだけが残っている
        val store = FakeStore(saved)
        val marker = FakeInstallMarker(hasMark = false)

        // When
        val restored = makeSession(store, marker).restore()

        // Then
        assertNull(restored)
        assertNull(store.current)
        assertTrue(marker.hasMark)
        assertTrue(server.requests.isEmpty())
    }

    @Test
    fun restore_storeUnreadable_doesNotDeleteLogin() = runTest {
        val store = FakeStore(saved).apply { breakDown(Operation.LOAD) }

        val restored = makeSession(store, FakeInstallMarker(hasMark = false)).restore()

        assertNull(restored)
        assertEquals(saved, store.current)
    }

    @Test
    fun login_brokenFileLeft_startsLoggedOutAndCanLogInAgain(@TempDir folder: Path) = runTest {
        // Given: 保存したファイルが壊れている。落ちずに、ログインしていない状態で始まる
        val file = folder.resolve("session").toFile().apply { writeText("broken content") }
        val store = EncryptedFileStore(file, StoredSession.serializer(), FakeKeyVault())
        assertNull(makeSession(store).restore())

        // When: ログインし直してから、次に起動する
        server.prepare(loginAnswer)
        makeSession(store).login("a@example.com", "Password1")
        val restored = makeSession(store).restore()

        // Then: 壊れたファイルは置き換わっていて、ログインが続く
        assertEquals("access-1", restored?.accessToken)
    }

    @Test
    fun login_beforeInstallMark_isKeptOnNextLaunch() = runTest {
        // Given: 最初の起動で、入れ直しの確認が済まないままログインした
        val store = FakeStore<StoredSession>()
        val marker = FakeInstallMarker(hasMark = false)
        server.prepare(loginAnswer)
        makeSession(store, marker).login("a@example.com", "Password1")

        // When: 次に起動する
        val restored = makeSession(store, marker).restore()

        // Then
        assertNotNull(restored)
    }

    // ユーザー情報

    @Test
    fun saveUser_loggedIn_isSavedWithoutChangingTokens() = runTest {
        val store = FakeStore(saved)

        makeSession(store).saveUser("""{"userId":1,"username":"hanako"}""")

        assertEquals(saved.copy(userJson = """{"userId":1,"username":"hanako"}"""), store.current)
    }

    @Test
    fun saveUser_notLoggedIn_savesNothing() = runTest {
        val store = FakeStore<StoredSession>()

        makeSession(store).saveUser("""{"userId":1}""")

        assertNull(store.current)
    }

    @Test
    fun saveUser_tooManyBytes_isIgnored() = runTest {
        // 日本語は1文字が3バイトなので、文字数が上限の半分でも超える
        val store = FakeStore(saved)
        val session = makeSession(store)

        session.saveUser("a".repeat(AuthSession.MAX_USER_JSON_BYTES + 1))
        session.saveUser("あ".repeat(AuthSession.MAX_USER_JSON_BYTES / 2))

        assertEquals(saved, store.current)
    }

    @Test
    fun saveUser_whileRenewing_isNotOverwritten() = runTest {
        // Given
        val store = FakeStore(saved)
        val session = makeSession(store)
        server.prepare(renewedAnswer)
        server.holdNext()

        // When: 取り直しの答えを待つ間に、ユーザー情報が変わる
        val renewal = async { session.renew() }
        runCurrent()
        session.saveUser("""{"userId":1,"username":"new"}""")
        server.release()
        renewal.await()

        // Then
        assertEquals(StoredSession("refresh-2", "access-2", """{"userId":1,"username":"new"}"""), store.current)
    }

    // ログアウト

    @Test
    fun logout_loggedIn_clearsStoreAndTellsServer() = runTest {
        val store = FakeStore(saved)
        server.prepare(jsonResponse(204, ""))

        makeSession(store).logout(LoginEnd.BY_USER)

        assertNull(store.current)
        val request = server.requests.single()
        assertEquals("https://photlas.jp/api/v1/auth/logout", request.url.toString())
        assertEquals(mapOf("refreshToken" to "refresh-1"), request.sentJson())
    }

    @Test
    fun logout_noNetwork_stillClearsStore() = runTest {
        val store = FakeStore(saved)
        server.prepare(null)

        makeSession(store).logout(LoginEnd.BY_USER)

        assertNull(store.current)
    }

    @Test
    fun logout_storeUndeletable_doesNotComeBackInThisLaunch() = runTest {
        // Given
        val store = FakeStore(saved).apply { breakDown(Operation.CLEAR) }
        val session = makeSession(store)

        // When
        session.logout(LoginEnd.BY_USER)
        session.saveUser("""{"userId":1}""")
        val renewal = session.renew()

        // Then: 消し損ねた中身を読み直して、取り直しを送らない
        assertEquals(RenewalOutcome.Invalid, renewal)
        assertEquals(listOf("logout"), server.requests.map { it.url.pathSegments.last() })
    }

    @Test
    fun logout_storeUndeletable_isClearedOnNextLaunch() = runTest {
        // Given
        val store = FakeStore(saved).apply { breakDown(Operation.CLEAR) }
        val marker = FakeInstallMarker(hasMark = true)
        makeSession(store, marker).logout(LoginEnd.BY_USER)

        // When: まだ消せないまま起動し、そのあと消せるようになってから起動する
        val restoredWhileBroken = makeSession(store, marker).restore()
        store.repair()
        val restored = makeSession(store, marker).restore()

        // Then
        assertNull(restoredWhileBroken)
        assertNull(restored)
        assertNull(store.current)
    }

    @Test
    fun login_afterUndeletableLogout_isKeptOnNextLaunch() = runTest {
        // Given
        val store = FakeStore(saved).apply { breakDown(Operation.CLEAR) }
        val marker = FakeInstallMarker(hasMark = true)
        val session = makeSession(store, marker)
        server.prepare(null, otherLoginAnswer)
        session.logout(LoginEnd.BY_USER)

        // When
        session.login("jiro@example.com", "Password1")
        val restored = makeSession(store, marker).restore()

        // Then
        assertEquals("""{"id":8}""", restored?.userJson)
    }

    @Test
    fun login_storeUnchangeable_doesNotBringPreviousLoginBackOnNextLaunch() = runTest {
        // Given: 前の人のログインが残ったまま、消すことも上書きもできない
        val store = FakeStore(saved).apply { breakDown(Operation.SAVE, Operation.CLEAR) }
        val marker = FakeInstallMarker(hasMark = true)
        server.prepare(otherLoginAnswer)
        makeSession(store, marker).login("jiro@example.com", "Password1")

        // When
        val restored = makeSession(store, marker).restore()

        // Then
        assertNull(restored)
    }

    @Test
    fun logout_notLoggedIn_sendsNothing() = runTest {
        makeSession(FakeStore()).logout(LoginEnd.BY_USER)

        assertTrue(server.requests.isEmpty())
    }

    // ログインが終わる知らせ（Spec#164）

    @Test
    fun logout_byUser_tellsBeforeErasingLogin() = runTest {
        makeSession(FakeStore(saved)).logout(LoginEnd.BY_USER)

        // 位置の記録を、ログインの情報より先に消せるように
        assertEquals(listOf(LoginEnd.BY_USER to saved), endedLogins.toList())
    }

    @Test
    fun logout_forcedByPasswordOrEmailChange_tellsExpired() = runTest {
        makeSession(FakeStore(saved)).logout(LoginEnd.EXPIRED)

        assertEquals(listOf(LoginEnd.EXPIRED), endedLogins.map { it.first })
    }

    @Test
    fun renew_refreshTokenInvalid_tellsExpiredBeforeErasingLogin() = runTest {
        // Given
        server.prepare(invalidAnswer)

        // When
        makeSession(FakeStore(saved)).renew()

        // Then
        assertEquals(listOf(LoginEnd.EXPIRED to saved), endedLogins.toList())
    }

    @Test
    fun renew_unavailable_tellsNothing() = runTest {
        // Given
        server.prepare(null)

        // When
        makeSession(FakeStore(saved)).renew()

        // Then
        assertTrue(endedLogins.isEmpty())
    }
}
