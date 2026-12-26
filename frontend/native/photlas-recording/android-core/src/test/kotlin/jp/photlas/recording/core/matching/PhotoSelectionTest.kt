package jp.photlas.recording.core.matching

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.time.Instant
import jp.photlas.recording.core.FakeParentKeyVault
import jp.photlas.recording.core.JdbcRecordDatabase
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.at
import jp.photlas.recording.core.camera
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.jupiter.api.io.TempDir

/** Spec#165（3.1・3.2）: 選んだ写真の受け取りと、一時ファイルの後始末のテスト */
class PhotoSelectionTest {
    @TempDir
    lateinit var root: File
    private val inboxFolder get() = File(root, "inbox")
    private val store by lazy { TrackStore(File(root, "records"), FakeParentKeyVault(), ::JdbcRecordDatabase) }
    private val selection by lazy {
        PhotoSelection(PhotoInbox(inboxFolder), FakePhotoReader, PhotoMatcher(store, now = { at(100_000) }))
    }
    private val fileNames get() = inboxFolder.list().orEmpty().toList()

    /** ファイルの中身に、撮影日時と QR の時刻をそのまま書いた写真として読む */
    private object FakePhotoReader : PhotoReading {
        override fun details(file: File) =
            PhotoDetails(camera("A"), CameraTime.ofExif(file.readText().substringBefore('|')), offset = null)

        override fun timeQrTime(file: File): Instant? =
            file.readText().substringAfter('|', "").toLongOrNull()?.let(::at)
    }

    private fun incoming(content: String, read: () -> InputStream? = { ByteArrayInputStream(content.encodeToByteArray()) }) =
        object : IncomingPhoto {
            override val name = "IMG_0001.HEIC"
            override val mimeType = "image/heic"
            override val fileExtension = "heic"
            override fun open() = read()
        }

    private val photo = incoming("2026:12:26 19:00:00")

    /** 日本時間の 19:00:20 に、19:00 の QR を写したもの */
    private val timeQr = incoming("2026:12:26 19:00:20|3600")

    // 受け取り

    @Test
    fun receive_photosAndTimeQr_returnsOnlyPhotos() = runTest {
        // When
        val picked = selection.receive(listOf(timeQr, photo))

        // Then
        val received = picked.photos.single()
        assertEquals("IMG_0001.HEIC" to "image/heic", received.name to received.mimeType)
        assertEquals("2026:12:26 19:00:00", received.file.readText())
        assertEquals(19L, received.byteCount)
        assertEquals(1, picked.timeQrCount)
        assertFalse(picked.hasLargeClockGap)
        assertEquals(listOf(received.file.name), fileNames, "QR の写真のファイルが残っている")
        assertFalse("IMG_0001" in received.file.name)
        assertTrue(received.file.name.endsWith(".heic"))
        assertEquals(1, store.cameraRecords().size)
    }

    @Test
    fun receive_timeQrWithLargeClockGap_tellsAndRemovesPhoto() = runTest {
        // When: 電池が切れて、2000年に戻ったカメラ
        val picked = selection.receive(listOf(incoming("2000:01:01 00:00:00|3600")))

        // Then
        assertEquals(emptyList(), picked.photos)
        assertEquals(0, picked.timeQrCount)
        assertTrue(picked.hasLargeClockGap)
        assertEquals(emptyList(), fileNames)
    }

    @Test
    fun receive_timeQrWithoutTakenAt_staysAsOrdinaryPhoto() = runTest {
        val picked = selection.receive(listOf(incoming("|3600")))
        assertEquals(1, picked.photos.size)
        assertEquals(0, picked.timeQrCount)
    }

    @Test
    fun receive_unreadablePhotos_countsThemAndLeavesNoFiles() = runTest {
        // Given: 選んだあとに消された写真と、途中で通信が切れたクラウドの写真
        val missing = incoming("") { null }
        val interrupted = incoming("") {
            object : InputStream() {
                private var count = 0
                override fun read(): Int = if (count++ < 10) 0 else throw IOException("disconnected")
            }
        }

        // When
        val picked = selection.receive(listOf(missing, photo, interrupted))

        // Then
        assertEquals(2, picked.unreadableCount)
        assertEquals(listOf(picked.photos.single().file.name), fileNames)
    }

    /** OS の画面では枚数を絞れないので、大量に選ばれたら、容量を使い切らないように1枚も写さない */
    @Test
    fun receive_moreThanFortyPhotos_receivesNothing() = runTest {
        val tooMany = selection.receive(List(41) { photo })
        assertTrue(tooMany.isOverLimit)
        assertEquals(emptyList(), tooMany.photos)
        assertEquals(emptyList(), fileNames)

        val justFits = selection.receive(List(40) { photo })
        assertFalse(justFits.isOverLimit)
        assertEquals(40, justFits.photos.size)
    }

    // 後始末

    @Test
    fun remove_onePhoto_deletesItsFileOnly() = runTest {
        // Given
        val picked = selection.receive(listOf(photo, photo)).photos
        val outside = File(root, "outside.txt").apply { writeText("keep") }

        // When
        selection.remove(listOf(picked[0].id, outside.path, "../${picked[1].file.name}"))

        // Then
        assertEquals(listOf(picked[1].file.name), fileNames)
        assertTrue(outside.exists())
    }

    @Test
    fun close_always_deletesAllFilesAndForgetsPhotos() = runTest {
        // Given
        val ids = selection.receive(listOf(photo)).photos.map { it.id }

        // When
        selection.close()

        // Then
        assertEquals(emptyList(), fileNames)
        assertFailsWith<UnknownIdException> { selection.matcher.match(ids) }
    }

    /** ログアウトと読み取りが重なっても、前の人の写真や QR のずれが残らないようにする */
    @Test
    fun receive_closedWhileReading_keepsNothing() = runTest {
        // Given: 1枚目を受け取ったところ
        val picked = async { selection.receive(listOf(photo, photo, timeQr)) }
        while (fileNames.isEmpty()) yield()

        // When
        selection.close()

        // Then
        assertEquals(emptyList(), picked.await().photos)
        assertEquals(emptyList(), fileNames)
        assertEquals(emptyList(), store.cameraRecords())
    }

    @Test
    fun loginDidEnd_cameraRecordSavedAfterErasing_deletesIt() = runTest {
        // Given: 位置の記録を消したあとに、読み取りの続きが QR のずれを保存した
        selection.receive(listOf(timeQr))
        assertEquals(1, store.cameraRecords().size)

        // When
        selection.loginDidEnd()

        // Then
        assertEquals(emptyList(), store.cameraRecords())
    }

    @Test
    fun removeAll_leftoversOfLastLaunch_deletesThem() = runTest {
        // Given: 投稿の途中でアプリが終了した
        selection.receive(listOf(photo))

        // When
        PhotoInbox(inboxFolder).removeAll()

        // Then
        assertEquals(emptyList(), fileNames)
    }
}
