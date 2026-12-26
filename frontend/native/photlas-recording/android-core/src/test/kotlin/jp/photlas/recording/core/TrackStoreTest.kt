package jp.photlas.recording.core

import java.io.File
import jp.photlas.recording.core.TrackStoreException.Reason
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.jupiter.api.io.TempDir

/** Spec#164: 記録の保存・暗号化・削除のテスト */
class TrackStoreTest {
    @TempDir
    lateinit var root: File
    private val folder get() = File(root, "records")
    private val databaseFile get() = File(folder, "records.sqlite")
    private val keys = FakeParentKeyVault()

    private fun makeStore(keys: ParentKeyVault = this.keys) = TrackStore(folder, keys, ::JdbcRecordDatabase)

    private fun runSql(sql: String) = JdbcRecordDatabase(databaseFile).use { it.execute(sql) }

    private fun assertFails(reason: Reason, work: () -> Unit) =
        assertEquals(reason, assertFailsWith<TrackStoreException> { work() }.reason)

    // 保存と暗号化

    @Test
    fun append_reopenedWithSameKey_returnsSameSessionAndPoints() {
        // Given
        val id = makeStore().createSession(sessionStartedAt())
        val points = listOf(pointAt(1.234), pointAt(61, latitude = -33.8568, longitude = 151.2153))
        for (point in points) makeStore().append(point, id)

        // When
        val reopened = makeStore()

        // Then
        assertEquals(listOf(StoredTrack(id, sessionStartedAt(), pointCount = 2)), reopened.sessions())
        assertEquals(points, reopened.points(id))
        assertEquals(points.last(), reopened.lastPoint(id))
    }

    @Test
    fun append_always_leavesNoPlainTextInFiles() {
        // Given
        val store = makeStore()

        // When
        val id = store.createSession(sessionStartedAt())
        store.append(pointAt(1), id)

        // Then
        val bytes = folder.allBytes
        assertTrue(bytes.isNotEmpty())
        for (word in listOf("Asia/Tokyo", "35.681236", "139.767125", "latitude", "startedAt")) {
            assertFalse(word.encodeToByteArray() in bytes, "$word が平文で残っている")
        }
    }

    @Test
    fun append_samePointTwice_isEncryptedDifferently() {
        // Given
        val store = makeStore()
        val id = store.createSession(sessionStartedAt())

        // When
        repeat(2) { store.append(pointAt(1), id) }

        // Then: 同じ場所にいたことを、暗号文を見比べて知られないように
        val bodies = JdbcRecordDatabase(databaseFile).use { database ->
            database.query("SELECT body FROM points") { it.bytes(0).toList() }
        }
        assertEquals(2, bodies.distinct().size)
    }

    @Test
    fun sessions_differentParentKey_throwsUnreadable() {
        // Given
        makeStore().createSession(sessionStartedAt())
        val otherKeys = FakeParentKeyVault().apply { create() }

        // When / Then
        assertFails(Reason.UNREADABLE) { makeStore(otherKeys).sessions() }
    }

    @Test
    fun sessions_copiedFromOtherSession_throwsUnreadable() {
        // Given
        val store = makeStore()
        store.createSession(sessionStartedAt())
        store.createSession(sessionStartedAt(100))
        store.close()

        // When: 別のセッションの中身を、鍵ごと写す
        runSql("UPDATE sessions SET (wrapped_key, body) = (SELECT wrapped_key, body FROM sessions WHERE id = 2) WHERE id = 1")

        // Then
        assertFails(Reason.UNREADABLE) { makeStore().sessions() }
    }

    @Test
    fun update_endedSession_keepsEndTimeAndReason() {
        // Given
        val store = makeStore()
        val id = store.createSession(sessionStartedAt())

        // When
        store.update(sessionStartedAt().ended(at(300), EndReason.MANUAL), id)

        // Then
        val info = makeStore().sessions().single().info
        assertEquals(at(300), info.endedAt)
        assertEquals(EndReason.MANUAL, info.endReason)
    }

    // 読めないとき

    @Test
    fun sessions_noFileYet_returnsEmptyWithoutMakingFiles() {
        assertEquals(emptyList(), makeStore().sessions())
        assertFalse(makeStore().hasRecords)
        assertNull(keys.current)
    }

    @Test
    fun sessions_parentKeyLost_throwsUnreadable() {
        // Given
        makeStore().createSession(sessionStartedAt())
        keys.current = null

        // When / Then
        assertFails(Reason.UNREADABLE) { makeStore().sessions() }
    }

    @Test
    fun sessions_keystoreTemporarilyUnavailable_throwsUnavailable() {
        // Given
        makeStore().createSession(sessionStartedAt())
        keys.isBroken = true

        // When / Then: 読めないだけなので、消してよい「壊れた」とは区別する
        assertFails(Reason.UNAVAILABLE) { makeStore().sessions() }
        keys.isBroken = false
        assertEquals(1, makeStore().sessions().size)
    }

    @Test
    fun sessions_brokenFile_throwsUnreadable() {
        // Given
        makeStore().apply { createSession(sessionStartedAt()) }.close()
        databaseFile.writeBytes(ByteArray(8_192) { 0x41 })

        // When / Then
        assertFails(Reason.UNREADABLE) { makeStore().sessions() }
    }

    @Test
    fun sessions_madeByNewerApp_throwsUnreadable() {
        // Given
        makeStore().apply { createSession(sessionStartedAt()) }.close()
        runSql("PRAGMA user_version = 999")

        // When / Then
        assertFails(Reason.UNREADABLE) { makeStore().sessions() }
    }

    // 消す

    @Test
    fun delete_oneSession_removesItsPointsAndKeyOnly() {
        // Given
        val store = makeStore()
        val first = store.createSession(sessionStartedAt())
        val second = store.createSession(sessionStartedAt(100))
        store.append(pointAt(1), first)
        store.append(pointAt(101), second)

        // When
        store.delete(first)

        // Then
        assertEquals(listOf(second), store.sessions().map { it.id })
        assertFails(Reason.SESSION_NOT_FOUND) { store.points(first) }
        assertFails(Reason.SESSION_NOT_FOUND) { store.append(pointAt(2), first) }
        assertEquals(listOf(pointAt(101)), store.points(second))
    }

    @Test
    fun delete_oneSession_overwritesItsBytesInFiles() {
        // Given
        val store = makeStore()
        val id = store.createSession(sessionStartedAt())
        store.createSession(sessionStartedAt(100))
        val wrappedKey = store.wrappedKey(id)
        assertTrue(wrappedKey in folder.allBytes)

        // When
        store.delete(id)

        // Then: 控えのファイルにも残らない
        assertFalse(wrappedKey in folder.allBytes)
    }

    @Test
    fun eraseRecords_always_removesFilesAndParentKeyAndStartsOver() {
        // Given
        val store = makeStore()
        val id = store.createSession(sessionStartedAt())
        store.append(pointAt(1), id)
        store.markExplained()
        val oldKey = assertNotNull(keys.current).encoded

        // When
        store.eraseRecords()

        // Then: 説明画面の印は残る
        assertNull(keys.current)
        assertFalse(store.hasRecords)
        assertFalse(folder.list().orEmpty().any { it.startsWith("records.sqlite") })
        assertTrue(store.isExplained)
        assertFails(Reason.SESSION_NOT_FOUND) { store.append(pointAt(2), id) }

        // Then: 次の記録では、新しい鍵で作り直す
        store.createSession(sessionStartedAt(500))
        assertNotEquals(oldKey.toList(), keys.current?.encoded?.toList())
        assertEquals(1, store.sessions().size)
    }

    @Test
    fun eraseRecords_unreadableRecords_canStartOver() {
        // Given
        makeStore().createSession(sessionStartedAt())
        keys.current = null

        // When
        makeStore().eraseRecords()

        // Then
        assertEquals(emptyList(), makeStore().sessions())
    }

    @Test
    fun eraseRecords_keyCannotBeDeleted_stillRemovesFiles() {
        // Given
        val store = makeStore()
        store.createSession(sessionStartedAt())
        keys.isBroken = true

        // When / Then: 鍵は次にアプリを開いたときに消し直せるよう、消せなかったことを伝える
        assertFailsWith<TrackStoreException> { store.eraseRecords() }
        assertFalse(store.hasRecords)
        keys.isBroken = false
        assertTrue(store.hasLeftovers)
    }

    // 説明画面の印・残り物

    @Test
    fun eraseEverything_always_removesRecordsAndMark() {
        // Given
        val store = makeStore()
        store.createSession(sessionStartedAt())
        store.markExplained()

        // When
        store.eraseEverything()

        // Then
        assertFalse(store.hasRecords)
        assertFalse(makeStore().isExplained)
        assertNull(keys.current)
        assertFalse(makeStore().hasLeftovers)
    }

    @Test
    fun eraseEverything_keyCannotBeDeleted_stillRemovesMark() {
        // Given
        val store = makeStore()
        store.createSession(sessionStartedAt())
        store.markExplained()
        keys.isBroken = true

        // When / Then
        assertFailsWith<TrackStoreException> { store.eraseEverything() }
        assertFalse(store.isExplained)
    }

    @Test
    fun eraseEverything_onlyParentKeyLeft_removesIt() {
        // Given
        keys.create()
        assertTrue(makeStore().hasLeftovers)

        // When
        makeStore().eraseEverything()

        // Then
        assertNull(keys.current)
        assertFalse(makeStore().hasLeftovers)
    }
}
