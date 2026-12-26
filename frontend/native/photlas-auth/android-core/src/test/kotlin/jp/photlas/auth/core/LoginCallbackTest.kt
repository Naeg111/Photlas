package jp.photlas.auth.core

import jp.photlas.auth.core.LoginCallback.Answer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Spec#163: ログインの戻り先の URL の読み取りのテスト */
class LoginCallbackTest {
    private val production = LoginCallback.Https(host = "photlas.jp", path = "/app/auth/callback")

    @Test
    fun readAnswer_code_isReturned() {
        assertEquals(Answer.Code("abc-_1"), production.readAnswer("https://photlas.jp/app/auth/callback?code=abc-_1"))
    }

    @Test
    fun readAnswer_error_isReturned() {
        assertEquals(
            Answer.Error("USER_SUSPENDED"),
            production.readAnswer("https://photlas.jp/app/auth/callback?error=USER_SUSPENDED"),
        )
    }

    @Test
    fun readAnswer_otherPlaceOrBrokenUrl_isIgnored() {
        val unknownUrls = listOf(
            "https://evil.example/app/auth/callback?code=abc",
            "https://photlas.jp.evil.example/app/auth/callback?code=abc",
            "https://photlas.jp@evil.example/app/auth/callback?code=abc",
            "https://user@photlas.jp/app/auth/callback?code=abc",
            "http://photlas.jp/app/auth/callback?code=abc",
            "https://photlas.jp:8443/app/auth/callback?code=abc",
            "https://photlas.jp/app/auth/callback/other?code=abc",
            "photlas://app/auth/callback?code=abc",
            "https://photlas.jp/app/auth/callback",
            "https://photlas.jp/app/auth/callback?code=",
            "https://photlas.jp/app/auth/callback?token=abc",
            "https://photlas.jp/app/auth/callback?code=abc&code=def",
            "https://photlas.jp/app/auth/callback?code=abc&error=USER_SUSPENDED",
            "https://photlas.jp/app/auth/callback?code=a%22b",
            "https://photlas.jp/app/auth/callback?code=a b",
            "not a url",
            "",
        )
        for (url in unknownUrls) {
            assertNull(production.readAnswer(url), url)
        }
    }

    @Test
    fun endpointCallback_https_usesSameHost() {
        val endpoint = ApiEndpoint.create("https://photlas.jp", allowsLocalHttp = true)

        assertEquals(production, endpoint?.loginCallback)
    }

    @Test
    fun endpointCallback_localServer_usesCustomScheme() {
        // Given: 手元のサーバーには https の戻り先がないので、開発用のビルドだけ独自スキームにする
        val callback = ApiEndpoint.create("http://localhost:8080", allowsLocalHttp = true)?.loginCallback

        // Then
        assertEquals(LoginCallback.CustomScheme, callback)
        assertEquals(Answer.Code("abc"), LoginCallback.CustomScheme.readAnswer("photlas://app/auth/callback?code=abc"))
        assertNull(LoginCallback.CustomScheme.readAnswer("photlas://other/auth/callback?code=abc"))
        assertNull(LoginCallback.CustomScheme.readAnswer("https://photlas.jp/app/auth/callback?code=abc"))
    }
}
