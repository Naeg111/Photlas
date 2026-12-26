package jp.photlas.auth.core

import java.io.File
import java.nio.file.Path
import java.security.ProviderException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import org.junit.jupiter.api.io.TempDir

/** Spec#163: 暗号化してファイルに保存する部品のテスト。鍵は、端末の安全な場所の代わりにその場で作る */
class EncryptedFileStoreTest {
    @TempDir
    lateinit var folder: Path

    private val file: File get() = folder.resolve("auth/session").toFile()
    private val keys = FakeKeyVault()
    private val session = StoredSession(refreshToken = "refresh-1", accessToken = "access-1", userJson = """{"name":"花子"}""")

    private fun makeStore(keys: KeyVault = this.keys) = EncryptedFileStore(file, StoredSession.serializer(), keys)

    @Test
    fun load_savedBefore_returnsSameContent() {
        makeStore().save(session)

        // アプリを起動し直したときと同じく、新しく作った部品で読む
        assertEquals(session, makeStore().load())
    }

    @Test
    fun load_nothingSaved_returnsNull() {
        assertNull(makeStore().load())
    }

    @Test
    fun save_always_leavesNoReadableToken() {
        makeStore().save(session)

        val content = file.readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(content.contains("refresh-1"))
        assertFalse(content.contains("refreshToken"))
        // 書き込みの途中のファイルも残さない
        assertEquals(listOf("session"), file.parentFile.list()?.toList())
    }

    @Test
    fun save_sameContentTwice_looksDifferent() {
        // 同じ暗号の始まりの値（IV）を使い回すと、中身を推測されやすくなる
        makeStore().save(session)
        val first = file.readBytes().toList()
        makeStore().save(session)

        assertNotEquals(first, file.readBytes().toList())
    }

    @Test
    fun load_changedByOthers_throws() {
        makeStore().save(session)
        val changed = file.readBytes().also { it[it.lastIndex] = (it.last() + 1).toByte() }
        file.writeBytes(changed)

        assertFailsWith<StoreException> { makeStore().load() }
    }

    @Test
    fun load_brokenFile_throws() {
        file.parentFile.mkdirs()
        for (content in listOf(byteArrayOf(), byteArrayOf(1, 2, 3))) {
            file.writeBytes(content)
            assertFailsWith<StoreException> { makeStore().load() }
        }
    }

    @Test
    fun load_keyReplaced_throws() {
        makeStore().save(session)

        assertFailsWith<StoreException> { makeStore(FakeKeyVault()).load() }
    }

    @Test
    fun save_keyUnavailable_throws() {
        // Android の鍵の仕組みは、調子が悪いときに ProviderException を投げる
        keys.isBroken = true

        assertFailsWith<StoreException> { makeStore().save(session) }
    }

    @Test
    fun clear_always_deletesFileAndKey() {
        // 鍵も消すと、壊れた鍵が残って次のログインも保存できない、ということが起きない
        makeStore().save(session)

        makeStore().clear()

        assertFalse(file.exists())
        assertFalse(keys.hasKey)
        assertNull(makeStore().load())
    }

    @Test
    fun clear_nothingSaved_doesNothing() {
        makeStore().clear()

        assertNull(makeStore().load())
    }

    private class FakeKeyVault : KeyVault {
        private var key: SecretKey? = null
        var isBroken = false
        val hasKey: Boolean get() = key != null

        override fun getOrCreateKey(): SecretKey {
            if (isBroken) throw ProviderException("Keystore operation failed")
            return key ?: KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it }
        }

        override fun deleteKey() {
            key = null
        }
    }
}
