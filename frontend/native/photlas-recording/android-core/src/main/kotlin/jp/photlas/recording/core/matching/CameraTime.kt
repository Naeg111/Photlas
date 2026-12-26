package jp.photlas.recording.core.matching

import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlinx.serialization.Serializable

/**
 * カメラの時計が示していた日時。どの地域の時刻かは、これだけでは分からない。
 *
 * 読み方は画面側（`frontend/src/utils/takenAt.ts`）と同じにする。同じデータ（`test-data/taken-at.json`）で確かめている。
 *
 * @property seconds この日時を UTC の時刻とみなしたときの、1970年からの秒数
 */
@Serializable
@JvmInline
value class CameraTime internal constructor(internal val seconds: Long) : Comparable<CameraTime> {
    /** 例: `2026-11-11T14:30:00` */
    val text: String get() = TEXT_FORMAT.format(LocalDateTime.ofEpochSecond(seconds, 0, ZoneOffset.UTC))

    /** 1970年1月1日から数えた日 */
    internal val day: Long get() = Math.floorDiv(seconds, SECONDS_PER_DAY)

    override fun compareTo(other: CameraTime): Int = seconds.compareTo(other.seconds)

    /** カメラの時計が UTC から [shift] だけ進んでいるとみなした、実際の時刻 */
    internal fun toInstant(shift: Duration): Instant = Instant.ofEpochSecond(seconds) - shift

    companion object {
        private const val SECONDS_PER_DAY = 86_400L
        private val TEXT_FORMAT = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss")
        private val EXIF_FORMAT =
            Regex("""^\s*([0-9]{4})[:/\-]([0-9]{2})[:/\-]([0-9]{2})[ T]([0-9]{2}):([0-9]{2}):([0-9]{2})(?![0-9])""")

        /** EXIF の DateTimeOriginal を読む。読めない値や、実在しない日時なら null */
        fun ofExif(value: String): CameraTime? {
            val numbers = EXIF_FORMAT.find(value)?.groupValues?.drop(1)?.map(String::toInt) ?: return null
            val (year, month, day) = numbers
            val (hour, minute, second) = numbers.drop(3)
            return try {
                CameraTime(LocalDateTime.of(year, month, day, hour, minute, second).toEpochSecond(ZoneOffset.UTC))
            } catch (_: DateTimeException) {
                null
            }
        }
    }
}

/** UTC との時差。世界の時差は、すべて15分の倍数 */
@Serializable
@JvmInline
value class UtcOffset internal constructor(val minutes: Int) {
    internal val duration: Duration get() = Duration.ofMinutes(minutes.toLong())

    companion object {
        private const val STEP_MINUTES = 15

        /** 世界で使われている時差の範囲（-12:00〜+14:00） */
        private val RANGE = -720..840
        private val EXIF_FORMAT = Regex("""([+\-])([0-9]{2}):([0-9]{2})""")

        /** EXIF の OffsetTimeOriginal（例: `+09:00`）を読む。使えない値なら null */
        fun ofExif(value: String): UtcOffset? {
            val (sign, hours, rest) = EXIF_FORMAT.matchEntire(value)?.destructured ?: return null
            if (rest.toInt() >= 60) return null
            val total = (hours.toInt() * 60 + rest.toInt()) * (if (sign == "-") -1 else 1)
            return UtcOffset(total).takeIf { total in RANGE && total % STEP_MINUTES == 0 }
        }

        /** いちばん近い15分の倍数に丸める。ありえる範囲の外なら null */
        internal fun rounding(gap: Duration): UtcOffset? {
            val steps = Math.round(gap.toSeconds() / (STEP_MINUTES * 60.0))
            // カメラの日付が大きくずれていると、Int に収まらないことがある
            val minutes = steps * STEP_MINUTES
            return if (minutes in RANGE.first.toLong()..RANGE.last) UtcOffset(minutes.toInt()) else null
        }
    }
}
