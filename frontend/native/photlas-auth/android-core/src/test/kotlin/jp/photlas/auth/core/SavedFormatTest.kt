package jp.photlas.auth.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.json.Json

/**
 * Spec#163: 端末に保存する形のテスト。
 *
 * 失敗したら、期待値ではなく本体を直す。公開したアプリがこの形で保存していて、読めないと全員がログアウトになる。
 */
class SavedFormatTest {
    @Test
    fun decodeSession_formatSavedByFirstVersion_isStillReadable() {
        val saved = """{"refreshToken":"refresh-1","accessToken":"access-1","userJson":"{\"userId\":1}"}"""

        assertEquals(
            StoredSession(refreshToken = "refresh-1", accessToken = "access-1", userJson = """{"userId":1}"""),
            Json.decodeFromString(StoredSession.serializer(), saved),
        )
    }

    @Test
    fun decodePendingLogin_formatSavedByFirstVersion_isStillReadable() {
        val saved = """{"codeVerifier":"verifier-1","startedAtMillis":1800000000000}"""

        assertEquals(
            PendingLogin(codeVerifier = "verifier-1", startedAt = Instant.ofEpochSecond(1_800_000_000)),
            Json.decodeFromString(PendingLogin.serializer(), saved),
        )
    }
}
