package jp.photlas.auth.core

import java.io.IOException
import java.net.CookieHandler
import java.net.CookieManager
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.measureTime
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.SocketEffect

/** Spec#163: 実際に通信する部品のテスト（この Mac の中のサーバーと通信する） */
class OkHttpSenderTest {
    private val server = MockWebServer()

    @BeforeTest
    fun startServer() = server.start()

    @AfterTest
    fun stopServer() = server.close()

    private fun send(path: String, timeout: Duration = 5.seconds): HttpResponse = runBlocking {
        OkHttpSender().send(HttpRequest(server.url(path), """{"refreshToken":"secret"}""", timeout))
    }

    @Test
    fun send_always_postsJsonAndReturnsAnswer() {
        // Given
        server.enqueue(MockResponse(code = 429, body = "{}").newBuilder().addHeader("Retry-After", "30").build())

        // When
        val response = send("/login")

        // Then
        val sent = server.takeRequest()
        assertEquals("POST /login", "${sent.method} ${sent.target}")
        assertEquals("application/json", sent.headers["Content-Type"])
        assertEquals("""{"refreshToken":"secret"}""", sent.body?.utf8())
        assertEquals(HttpResponse(status = 429, body = "{}", retryAfter = "30"), response)
    }

    @Test
    fun send_redirected_doesNotSendTokenToNewLocation() {
        // 307 の転送に従うと、同じ本文（更新用トークン）を転送先にも送ってしまう
        val redirects = listOf(302, 307)
        for (status in redirects) {
            server.enqueue(MockResponse(code = status).newBuilder().addHeader("Location", "/stolen").build())

            assertEquals(status, send("/refresh").status)
        }
        assertEquals(redirects.size, server.requestCount)
    }

    @Test
    fun send_connectionLostAfterSending_doesNotSendAgain() {
        // Given: 同じ更新用トークンを2回送ると、2回目が「盗まれた」とみなされるおそれがある
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        server.enqueue(MockResponse(body = "{}"))

        // When
        assertFailsWith<IOException> { send("/refresh") }

        // Then
        assertEquals(1, server.requestCount)
    }

    @Test
    fun send_reusedConnectionLost_doesNotSendAgain() = runBlocking<Unit> {
        // Given: 前の通信でつないだ相手が、2回目の要求を受け取ってから切れる
        val sender = OkHttpSender()
        val request = HttpRequest(server.url("/refresh"), "{}", 5.seconds)
        server.enqueue(MockResponse(body = "{}"))
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        server.enqueue(MockResponse(body = "{}"))
        sender.send(request)

        // When
        assertFailsWith<IOException> { sender.send(request) }

        // Then
        assertEquals(2, server.requestCount)
    }

    @Test
    fun send_noAnswer_stopsAtTimeout() {
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.Stall).build())

        val elapsed = measureTime {
            assertFailsWith<IOException> { send("/refresh", timeout = 300.milliseconds) }
        }
        assertTrue(elapsed < 3.seconds, "$elapsed")
    }

    @Test
    fun send_answerWithCookie_keepsNothingOnDevice() {
        // Given: Capacitor は、アプリ全体で使う Cookie の置き場所を用意する。そこにも入れない
        val shared = CookieManager()
        val previous = CookieHandler.getDefault()
        CookieHandler.setDefault(shared)
        repeat(2) {
            server.enqueue(MockResponse(body = "{}").newBuilder().addHeader("Set-Cookie", "JSESSIONID=1").build())
        }

        // When
        try { repeat(2) { send("/login") } } finally { CookieHandler.setDefault(previous) }

        // Then
        assertEquals(0, shared.cookieStore.cookies.size)
        repeat(2) { assertNull(server.takeRequest().headers["Cookie"]) }
    }
}
