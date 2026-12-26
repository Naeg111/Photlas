package jp.photlas.auth.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** Spec#163: API の呼び先の確かめ方のテスト */
class ApiEndpointTest {
    @Test
    fun create_https_isAccepted() {
        val endpoint = ApiEndpoint.create("https://photlas.jp", allowsLocalHttp = false)

        assertEquals("https://photlas.jp/api/v1/auth/login", endpoint?.urlFor("auth/login").toString())
    }

    @Test
    fun create_httpLocalhost_isAcceptedOnlyForDevelopment() {
        assertNotNull(ApiEndpoint.create("http://localhost:8080", allowsLocalHttp = true))
        assertNull(ApiEndpoint.create("http://localhost:8080", allowsLocalHttp = false))
    }

    @Test
    fun create_unsafeUrl_isRejected() {
        val unsafeUrls = listOf(
            "http://photlas.jp",
            "http://localhost.example.com",
            "http://localhost@example.com",
            "https://user:pass@photlas.jp",
            "ftp://photlas.jp",
            "photlas.jp",
            "",
        )
        for (url in unsafeUrls) {
            assertNull(ApiEndpoint.create(url, allowsLocalHttp = true), url)
        }
    }
}
