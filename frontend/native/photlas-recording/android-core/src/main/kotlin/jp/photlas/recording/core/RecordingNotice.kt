package jp.photlas.recording.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/**
 * 利用者に知らせること。名前は保存した中身で使うので、変えない。
 *
 * @property code 画面側に渡す名前。`frontend/src/native/photlasRecording.ts` と合わせる
 */
enum class RecordingNotice(val code: String) {
    TIME_LIMIT("timeLimit"),
    BATTERY("battery"),
    INTERRUPTED("interrupted"),
    CANNOT_SAVE("cannotSave"),
    LOCATION_SETTINGS_CHANGED("locationSettingsChanged"),
    SIMULATED_LOCATION("simulatedLocation"),

    /** 記録中にログインが切れたので、止めて消した */
    LOGIN_EXPIRED("loginExpired"),

    /** 記録を読めなくなったので、消した */
    UNREADABLE("unreadable"),
    ;

    internal companion object {
        /** 自分で止めたときは、知らせることがないので null */
        fun of(reason: EndReason): RecordingNotice? = entries.find { it.name == reason.name }
    }
}

/**
 * 次にアプリを開いたときに出す知らせを、取っておく場所。
 *
 * ログインが切れて記録を消したことも知らせるので、記録とは別のファイルに置き、記録を消しても残す。
 * 位置や時刻は入れない。
 */
class NoticeBoard(private val file: File) {
    private val notices: List<RecordingNotice>
        get() = try {
            if (file.exists()) Json.decodeFromString(file.readText()) else emptyList()
        } catch (_: IOException) {
            emptyList()
        } catch (_: SerializationException) {
            emptyList()
        }

    /** 同じ知らせは、1つにまとめる */
    internal fun add(notice: RecordingNotice) {
        val current = notices
        if (notice !in current) save(current + notice)
    }

    internal fun takeAll(): List<RecordingNotice> = notices.also { if (it.isNotEmpty()) save(emptyList()) }

    /** 保存できなくても、記録の処理は止めない。知らせが出ないだけで済む */
    private fun save(notices: List<RecordingNotice>) {
        val unfinishedFile = File(file.path + ".tmp")
        try {
            Files.createDirectories(file.absoluteFile.parentFile.toPath())
            unfinishedFile.writeText(Json.encodeToString(notices))
            Files.move(unfinishedFile.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        } catch (_: IOException) {
            return
        }
    }
}
