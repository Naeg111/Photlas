package jp.photlas.recording.core.matching

import java.io.File
import java.time.Instant
import jp.photlas.recording.core.TrackStoreException
import kotlinx.coroutines.yield

/** 写真のファイルから、照合に使う情報を読む。端末の中だけで行う。特殊な写真では、いろいろな例外で失敗する */
interface PhotoReading {
    fun details(file: File): PhotoDetails

    /** 写っている時刻合わせ用の QR コードの時刻。写っていないか、読み取れなければ null */
    fun timeQrTime(file: File): Instant?
}

/**
 * 受け取った写真1枚。
 *
 * @property id 照合するときに使う番号
 */
data class PickedPhoto(val id: String, val file: File, val name: String, val mimeType: String, val byteCount: Long)

/**
 * @property photos 時刻合わせ用の QR コードの写真は含まない
 * @property timeQrCount 読み取れた時刻合わせ用の QR コードの枚数
 * @property hasLargeClockGap カメラの日付が大きくずれていて、使えない QR コードがあったか
 * @property unreadableCount 読めなかった写真の枚数
 * @property isOverLimit 選んだ枚数が多すぎて、1枚も受け取らなかったか
 */
data class PickedPhotos(
    val photos: List<PickedPhoto> = emptyList(),
    val timeQrCount: Int = 0,
    val hasLargeClockGap: Boolean = false,
    val unreadableCount: Int = 0,
    val isOverLimit: Boolean = false,
)

/**
 * 投稿画面で選んだ写真の、受け取りから後始末まで（Spec#165 の 3.1・3.2）。
 *
 * [receive] の途中で [close] などを呼べるように、すべて同じ、1つずつ動く処理の列から呼ぶ。
 */
class PhotoSelection(private val inbox: PhotoInbox, private val reader: PhotoReading, val matcher: PhotoMatcher) {
    private val files = mutableMapOf<String, File>()

    /** 閉じた回数。読み取っている途中で閉じられたことに気づくために使う */
    private var closeCount = 0

    /** 選んだ写真を受け取る。時刻合わせ用の QR コードの写真は、読み取ったら消す */
    suspend fun receive(incoming: List<IncomingPhoto>): PickedPhotos {
        if (incoming.size > MAX_COUNT) return PickedPhotos(isOverLimit = true)
        val countAtStart = closeCount
        val received = mutableListOf<Received>()
        for (photo in incoming) {
            // ほかの処理（閉じるなど）が入れるように、1枚ごとに譲る
            yield()
            if (closeCount != countAtStart) return PickedPhotos()
            received += receiveOne(photo)
        }
        return PickedPhotos(
            photos = register(received.filterIsInstance<Received.Photo>()),
            timeQrCount = received.count { it is Received.TimeQr },
            hasLargeClockGap = Received.LargeClockGap in received,
            unreadableCount = received.count { it is Received.Unreadable },
        )
    }

    /** 一覧から外した写真の、ファイルも消す */
    fun remove(ids: List<String>) {
        matcher.remove(ids)
        ids.mapNotNull(files::remove).forEach(inbox::remove)
    }

    /** ログアウトと照合が重なり、消したあとに保存されたカメラの記録があれば、それも消す */
    fun loginDidEnd() {
        close()
        matcher.forgetCameras()
    }

    /** 投稿画面を閉じたとき */
    fun close() {
        closeCount += 1
        matcher.reset()
        files.clear()
        inbox.removeAll()
    }

    private sealed interface Received {
        class Photo(val source: IncomingPhoto, val file: File, val details: PhotoDetails) : Received
        data object TimeQr : Received
        data object LargeClockGap : Received
        data object Unreadable : Received
    }

    private fun receiveOne(photo: IncomingPhoto): Received {
        val file = inbox.accept(photo) ?: return Received.Unreadable
        val details = readDetails(file)
        if (details == null) {
            inbox.remove(file)
            return Received.Unreadable
        }
        val isUsable = learnTimeQr(file, details) ?: return Received.Photo(photo, file, details)
        inbox.remove(file)
        return if (isUsable) Received.TimeQr else Received.LargeClockGap
    }

    /** @return 読めなければ null。1枚のために、アプリが落ちたり、ほかの写真まで受け取れなくなったりしないようにする */
    private fun readDetails(file: File): PhotoDetails? = try {
        reader.details(file)
    } catch (_: RuntimeException) {
        null
    }

    /** @return 使える QR コードか。写っていないか、読み取れず、ふつうの写真として扱うなら null */
    private fun learnTimeQr(file: File, details: PhotoDetails): Boolean? {
        val takenAt = details.takenAt ?: return null
        val qrTime = readTimeQr(file) ?: return null
        return try {
            matcher.learn(TimeQrReading(details.camera, takenAt, qrTime))
        } catch (_: TrackStoreException) {
            null
        }
    }

    /** QR コードを探せなくても、写真そのものは投稿できるので、写っていないものとして扱う */
    private fun readTimeQr(file: File): Instant? = try {
        reader.timeQrTime(file)
    } catch (_: RuntimeException) {
        null
    } catch (_: OutOfMemoryError) {
        // QR コードを探すには写真を広げるので、メモリが足りないことがある
        null
    }

    private fun register(received: List<Received.Photo>): List<PickedPhoto> {
        val ids = matcher.add(received.map { it.details })
        return ids.zip(received) { id, photo ->
            files[id] = photo.file
            PickedPhoto(id, photo.file, photo.source.name, photo.source.mimeType, photo.file.length())
        }
    }

    private companion object {
        /**
         * 一度に受け取る枚数。OS の画面では枚数を絞れないので、大量に選ばれたときに、空き容量を使い切らないようにする。
         * 投稿できるのは20枚までだが、QR コードの写真などを除いてから数えるので、余裕を持たせる
         */
        const val MAX_COUNT = 40
    }
}
