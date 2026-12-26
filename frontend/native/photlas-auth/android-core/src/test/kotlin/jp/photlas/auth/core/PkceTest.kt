package jp.photlas.auth.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/** Spec#163: ログインを始めた本人かを確かめる値（PKCE）のテスト */
class PkceTest {
    @Test
    fun challenge_knownVerifier_matchesStandardExample() {
        // Given: RFC 7636 の付録 B に載っている例
        val pkce = Pkce(verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")

        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", pkce.challenge)
    }

    @Test
    fun init_always_makesValueServerAccepts() {
        // サーバーは、43〜128文字の決まった文字だけを受け付ける
        repeat(100) {
            val verifier = Pkce().verifier
            assertTrue(Regex("[A-Za-z0-9._~-]{43,128}").matches(verifier), verifier)
        }
    }

    @Test
    fun init_twice_makesDifferentValues() {
        assertNotEquals(Pkce().verifier, Pkce().verifier)
    }
}
