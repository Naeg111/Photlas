package jp.photlas.auth.core

import java.time.Duration
import jp.photlas.auth.core.FakeStore.Operation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.HttpUrl.Companion.toHttpUrl

/** Spec#163: Google・LINE でのログインのテスト */
@OptIn(ExperimentalCoroutinesApi::class)
class SocialLoginTest {
    private val server = FakeServer()
    private val store = FakeStore<StoredSession>()
    private val pendingStore = FakeStore<PendingLogin>()
    private val page = FakeLoginPage()
    private val clock = FakeClock()

    private val loggedInAnswer = jsonResponse(
        200, """{"token":"access-1","refreshToken":"refresh-1","linkConfirmationRequired":false}""",
    )
    private val linkRequiredAnswer = jsonResponse(
        200, """{"linkConfirmationRequired":true,"linkConfirmationToken":"link-1","provider":"GOOGLE"}""",
    )
    private val exchangeRefused = jsonResponse(400, """{"code":"EXCHANGE_CODE_INVALID"}""")
    private val callbackUrl = "https://photlas.jp/app/auth/callback"
    private val returnedUrl = "$callbackUrl?code=code-1"
    private val loggedIn = SocialLoginOutcome.LoggedIn("access-1")

    private val endpoint = checkNotNull(ApiEndpoint.create("https://photlas.jp", allowsLocalHttp = false))

    private fun TestScope.makeSession() = AuthSession(
        api = AuthApi(endpoint, server),
        store = store,
        installMarker = FakeInstallMarker(hasMark = true),
        dispatcher = StandardTestDispatcher(testScheduler),
        onSaveFailure = {},
        willEndLogin = {},
    )

    private fun TestScope.makeLogin() = SocialLogin(
        session = makeSession(),
        endpoint = endpoint,
        api = AuthApi(endpoint, server),
        dependencies = SocialLogin.Dependencies(
            pendingStore = pendingStore,
            loginPage = page,
            dispatcher = StandardTestDispatcher(testScheduler),
            now = { clock.now },
        ),
    )

    private fun openedQuery(name: String): String? = page.openedUrls.last().toHttpUrl().queryParameter(name)

    private fun sentChallenge(): String = Pkce(server.requests.first().sentJson().getValue("codeVerifier")).challenge

    private fun putPending() {
        pendingStore.current = PendingLogin(codeVerifier = "saved-verifier", startedAt = clock.now)
    }

    // ログインの画面から戻ってきたとき

    @Test
    fun logIn_google_opensAuthorizationPageForApp() = runTest {
        makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "zh-TW")

        val url = page.openedUrls.single().toHttpUrl()
        assertEquals("photlas.jp", url.host)
        assertEquals("/api/v1/auth/oauth2/authorization/google", url.encodedPath)
        assertEquals("1", openedQuery("app"))
        assertEquals("zh-TW", openedQuery("lang"))
        assertEquals(43, openedQuery("code_challenge")?.length)
        assertEquals(listOf<LoginCallback>(LoginCallback.Https("photlas.jp", "/app/auth/callback")), page.callbacks)
    }

    @Test
    fun logIn_returnedWithCode_exchangesItWithMatchingVerifier() = runTest {
        // Given
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(loggedInAnswer)

        // When
        val outcome = makeLogin().logIn(SocialLoginProvider.LINE, language = "ja")

        // Then
        assertEquals(loggedIn, outcome)
        val request = server.requests.single()
        assertEquals("https://photlas.jp/api/v1/auth/exchange", request.url.toString())
        assertEquals("code-1", request.sentJson()["code"])
        assertEquals("APP", request.sentJson()["clientType"])
        assertEquals(openedQuery("code_challenge"), sentChallenge())
    }

    @Test
    fun logIn_succeeded_keepsRefreshTokenInsideAndForgetsVerifier() = runTest {
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(loggedInAnswer)

        makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        // ユーザー情報は、画面側が取ってきてから saveUser で入れる
        assertEquals(StoredSession("refresh-1", "access-1", "{}"), store.current)
        assertNull(pendingStore.current)
    }

    @Test
    fun logIn_accountAlreadyExists_returnsLinkRequestAndSavesNothing() = runTest {
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(linkRequiredAnswer)

        val outcome = makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        assertEquals(SocialLoginOutcome.LinkRequired(confirmationToken = "link-1", provider = "GOOGLE"), outcome)
        assertNull(store.current)
    }

    @Test
    fun logIn_closedByUser_returnsCancelledAndForgetsVerifier() = runTest {
        page.prepare(LoginPageResult.Cancelled)

        val outcome = makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        assertEquals(SocialLoginOutcome.Cancelled, outcome)
        assertNull(pendingStore.current)
        assertTrue(server.requests.isEmpty())
    }

    @Test
    fun logIn_pageCouldNotOpen_returnsIncomplete() = runTest {
        page.prepare(LoginPageResult.Failed)

        assertEquals(SocialLoginOutcome.Incomplete, makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja"))
    }

    @Test
    fun logIn_returnedWithError_returnsServerCode() = runTest {
        page.prepare(LoginPageResult.Returned("$callbackUrl?error=USER_SUSPENDED"))

        val outcome = makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        assertEquals(SocialLoginOutcome.Refused("USER_SUSPENDED"), outcome)
        assertNull(pendingStore.current)
    }

    @Test
    fun logIn_exchangeFailed_returnsReason() = runTest {
        val failures = listOf(
            exchangeRefused to AuthFailure.Rejected(exchangeRefused.status, exchangeRefused.body, retryAfter = null),
            null to AuthFailure.Unreachable,
            jsonResponse(200, """{"token":"access-1"}""") to AuthFailure.UnexpectedAnswer,
            jsonResponse(200, """{"linkConfirmationRequired":true}""") to AuthFailure.UnexpectedAnswer,
            jsonResponse(200, "<html></html>") to AuthFailure.UnexpectedAnswer,
        )
        for ((answer, reason) in failures) {
            page.prepare(LoginPageResult.Returned(returnedUrl))
            server.prepare(answer)

            val outcome = makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

            assertEquals(SocialLoginOutcome.Failed(reason), outcome)
        }
        assertNull(store.current)
    }

    @Test
    fun logIn_tooSlow_returnsIncompleteWithoutSendingCode() = runTest {
        // Given: ログインの画面を開いてから、10分たって戻ってきた
        page.prepare(LoginPageResult.Returned(returnedUrl)) { clock.advanceBy(Duration.ofMinutes(10)) }

        val outcome = makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        assertEquals(SocialLoginOutcome.Incomplete, outcome)
        assertTrue(server.requests.isEmpty())
        assertNull(pendingStore.current)
    }

    @Test
    fun logIn_justInTime_succeeds() = runTest {
        page.prepare(LoginPageResult.Returned(returnedUrl)) { clock.advanceBy(Duration.ofSeconds(599)) }
        server.prepare(loggedInAnswer)

        assertEquals(loggedIn, makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja"))
    }

    @Test
    fun logIn_storeUnwritable_stillSucceeds() = runTest {
        // 合言葉を保管場所に書けなくても、アプリが動いている間は覚えている
        pendingStore.breakDown(Operation.LOAD, Operation.SAVE, Operation.CLEAR)
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(loggedInAnswer)

        assertEquals(loggedIn, makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja"))
    }

    @Test
    fun logIn_calledTwice_makesNewVerifierEachTime() = runTest {
        val login = makeLogin()

        login.logIn(SocialLoginProvider.GOOGLE, language = "ja")
        val first = openedQuery("code_challenge")
        login.logIn(SocialLoginProvider.GOOGLE, language = "ja")

        assertNotEquals(first, openedQuery("code_challenge"))
    }

    @Test
    fun logIn_calledWhilePageIsOpen_doesNotBreakFirstLogin() = runTest {
        // Given: ログインの画面を出している間に、もう一度始めようとする
        val login = makeLogin()
        page.prepare(LoginPageResult.Returned(returnedUrl)) {
            assertEquals(SocialLoginOutcome.Incomplete, login.logIn(SocialLoginProvider.LINE, language = "ja"))
        }
        server.prepare(loggedInAnswer)

        // When
        val first = login.logIn(SocialLoginProvider.GOOGLE, language = "ja")

        // Then
        assertEquals(loggedIn, first)
        assertEquals(1, page.openedUrls.size)
        assertEquals(openedQuery("code_challenge"), sentChallenge())
    }

    // 戻り先の URL を、あとから受け取ったとき

    @Test
    fun finish_screenRemadeWhilePageIsOpen_usesSavedVerifier() = runTest {
        // Given: ログインの画面を出している間に、アプリの画面が作り直されて、待っている側がいなくなる
        val login = makeLogin()
        page.prepare(LoginPageResult.Cancelled) { awaitCancellation() }
        server.prepare(loggedInAnswer)
        val waiting = launch { login.logIn(SocialLoginProvider.GOOGLE, language = "ja") }
        runCurrent()
        waiting.cancelAndJoin()
        assertNotNull(pendingStore.current)

        // When
        val outcome = login.finish(returnedUrl)

        // Then
        assertEquals(loggedIn, outcome)
        assertEquals(openedQuery("code_challenge"), sentChallenge())
    }

    @Test
    fun finish_whileLoginPageIsOpen_isIgnoredAndLoginContinues() = runTest {
        // Given: ログインの画面を出している間に、ほかの人が作ったリンクを開かされる
        val login = makeLogin()
        page.prepare(LoginPageResult.Returned(returnedUrl)) {
            assertEquals(SocialLoginOutcome.Ignored, login.finish("$callbackUrl?code=strange"))
        }
        server.prepare(loggedInAnswer)

        // When
        val outcome = login.logIn(SocialLoginProvider.GOOGLE, language = "ja")

        // Then
        assertEquals(loggedIn, outcome)
        assertEquals("code-1", server.requests.single().sentJson()["code"])
    }

    @Test
    fun finish_sameUrlAsLoginPageReturned_isIgnored() = runTest {
        // Given: ログインの画面で受け取った URL が、リンクとしても届く
        val login = makeLogin()
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(loggedInAnswer)
        login.logIn(SocialLoginProvider.GOOGLE, language = "ja")

        // When
        val byLink = login.finish(returnedUrl)

        // Then: ログインできているのに「完了できませんでした」と出さない
        assertEquals(SocialLoginOutcome.Ignored, byLink)
        assertEquals("refresh-1", store.current?.refreshToken)
        assertEquals(1, server.requests.size)
    }

    @Test
    fun finish_brokenUrl_keepsLoginInProgress() = runTest {
        // Given
        putPending()
        server.prepare(loggedInAnswer)
        val login = makeLogin()

        // When: 形の崩れたリンクのあとに、本物の戻り先が届く
        val broken = login.finish(callbackUrl)
        val genuine = login.finish(returnedUrl)

        // Then
        assertEquals(SocialLoginOutcome.Incomplete, broken)
        assertEquals(loggedIn, genuine)
    }

    @Test
    fun finish_afterRestart_usesSavedVerifier() = runTest {
        // Given: ログインの画面を出している間に、アプリが閉じられた
        putPending()
        clock.advanceBy(Duration.ofMinutes(1))
        server.prepare(loggedInAnswer)

        // When
        val outcome = makeLogin().finish(returnedUrl)

        // Then
        assertEquals(loggedIn, outcome)
        assertEquals("saved-verifier", server.requests.single().sentJson()["codeVerifier"])
    }

    @Test
    fun finish_loginNotStartedHere_isNotAccepted() = runTest {
        // ほかの人が作ったリンクで、その人のアカウントにログインさせられるのを防ぐ
        val login = makeLogin()

        assertEquals(SocialLoginOutcome.Incomplete, login.finish(returnedUrl))
        assertEquals(SocialLoginOutcome.Incomplete, login.finish("$callbackUrl?error=USER_SUSPENDED"))
        assertTrue(server.requests.isEmpty())
    }

    @Test
    fun finish_codeRejected_usesUpVerifier() = runTest {
        // Given: アプリが閉じられたあと、ほかの人が作ったコード付きのリンクを開かされる
        putPending()
        server.prepare(exchangeRefused, loggedInAnswer)
        val login = makeLogin()

        // When
        val first = login.finish(returnedUrl)
        val second = login.finish(returnedUrl)

        // Then: ログインはできない。合言葉は1回しか使えない決まりなので、本人もやり直しになる
        val reason = AuthFailure.Rejected(exchangeRefused.status, exchangeRefused.body, retryAfter = null)
        assertEquals(SocialLoginOutcome.Failed(reason), first)
        assertEquals(SocialLoginOutcome.Incomplete, second)
        assertNull(store.current)
    }

    @Test
    fun finish_tooLate_isNotAccepted() = runTest {
        // Given: アプリが閉じられてから、10分たって戻り先が届く
        putPending()
        clock.advanceBy(Duration.ofMinutes(10))

        // When
        val outcome = makeLogin().finish(returnedUrl)

        // Then: コードはサーバーに送らず、残っていた合言葉も消す
        assertEquals(SocialLoginOutcome.Incomplete, outcome)
        assertTrue(server.requests.isEmpty())
        assertNull(pendingStore.current)
    }

    @Test
    fun finish_clockMovedBack_isNotAccepted() = runTest {
        // 端末の時計を戻しても、期限を延ばせない
        putPending()
        clock.advanceBy(Duration.ofHours(-1))

        assertEquals(SocialLoginOutcome.Incomplete, makeLogin().finish(returnedUrl))
    }

    // 連携の確認

    @Test
    fun confirmLink_succeeded_logsInFromApp() = runTest {
        server.prepare(jsonResponse(200, """{"email":"taro@example.com","token":"access-1","refreshToken":"refresh-1"}"""))

        val outcome = makeLogin().confirmLink("link-1")

        assertEquals(loggedIn, outcome)
        assertEquals("refresh-1", store.current?.refreshToken)
        val request = server.requests.single()
        assertEquals("https://photlas.jp/api/v1/auth/oauth2/confirm-link", request.url.toString())
        assertEquals(mapOf("token" to "link-1", "clientType" to "APP"), request.sentJson())
    }

    // ログインしたあと

    @Test
    fun restore_closedBeforeUserWasSaved_returnsEmptyUser() = runTest {
        // Given: ログインできた直後、ユーザー情報を入れる前にアプリが閉じられた
        page.prepare(LoginPageResult.Returned(returnedUrl))
        server.prepare(loggedInAnswer, jsonResponse(200, """{"token":"access-2","refreshToken":"refresh-2"}"""))
        makeLogin().logIn(SocialLoginProvider.GOOGLE, language = "ja")

        // When
        val restored = makeSession().restore()

        // Then: 画面側は、ユーザーが分からないログインを続けず、ログインし直しにする
        assertEquals("{}", restored?.userJson)
    }
}
