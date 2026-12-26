package jp.photlas.recording.core

import java.time.Duration
import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * 記録が終わった理由。名前は保存した中身で使うので、変えない。
 *
 * @property code 画面側に渡す名前。`frontend/src/native/photlasRecording.ts` と合わせる
 */
@Serializable
enum class EndReason(val code: String) {
    /** 自分で止めた */
    MANUAL("manual"),
    TIME_LIMIT("timeLimit"),
    BATTERY("battery"),

    /** アプリや端末が終了して、途切れた */
    INTERRUPTED("interrupted"),
    CANNOT_SAVE("cannotSave"),
    LOCATION_SETTINGS_CHANGED("locationSettingsChanged"),

    /** 位置を偽るアプリなどの、偽の位置しか届かなかった */
    SIMULATED_LOCATION("simulatedLocation"),
}

/** その時刻から使っていたタイムゾーン。名前は、例えば `Asia/Taipei` */
@Serializable
data class ZoneChange(@Serializable(InstantAsMillis::class) val since: Instant, val name: String)

/**
 * 1回の記録（撮影セッション）の情報。項目の名前は、保存した記録を読めなくなるので変えない。
 *
 * @property timeZones 途中でタイムゾーンが変わるたびに増える。最初の1件は、始めたときのもの
 */
@Serializable
data class SessionInfo(
    @Serializable(InstantAsMillis::class) val startedAt: Instant,
    val timeZones: List<ZoneChange>,
    @Serializable(InstantAsMillis::class) val endedAt: Instant? = null,
    val endReason: EndReason? = null,
) {
    internal val duration: Duration get() = endedAt?.let { Duration.between(startedAt, it) } ?: Duration.ZERO

    /** 途中で端末の時計を戻されても、終わりが始まりより前にならないようにする */
    internal fun ended(time: Instant, reason: EndReason): SessionInfo =
        copy(endedAt = maxOf(startedAt, time), endReason = reason)

    internal fun movedToTimeZone(name: String, time: Instant): SessionInfo =
        copy(timeZones = timeZones + ZoneChange(time, name))

    internal companion object {
        fun start(time: Instant, timeZoneName: String) = SessionInfo(time, listOf(ZoneChange(time, timeZoneName)))
    }
}

/** 端末に保存されている記録1回分。位置は含まない */
data class StoredTrack(val id: Long, val info: SessionInfo, val pointCount: Int)
