package jp.photlas.recording.core.matching

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import jp.photlas.recording.core.StoredTrack
import jp.photlas.recording.core.TimeQrCode

/**
 * 端末にある記録の時間と、そのときのスマートフォンのタイムゾーン。
 *
 * @param now 記録中のものは、今の時刻までを記録の時間とみなす
 */
internal class PhoneTimeline(tracks: List<StoredTrack>, now: Instant) {
    data class Session(val id: Long, val start: Instant, val end: Instant) {
        operator fun contains(time: Instant): Boolean = time in start..end
    }

    /**
     * 1つのタイムゾーンにいた間。
     *
     * @property days その地域での日付
     */
    private data class Stay(val zone: ZoneId, val sessionId: Long, val start: Instant, val days: LongRange) {
        fun distanceTo(day: Long): Long = maxOf(0, days.first - day, day - days.last)
    }

    /** その時差だった地域 */
    data class Place(val zone: ZoneId, val isDaylight: Boolean)

    private val sessions = tracks.map {
        Session(it.id, it.info.startedAt, maxOf(it.info.startedAt, it.info.endedAt ?: now))
    }
    private val stays = tracks.zip(sessions).flatMap { (track, session) -> staysIn(track, session) }

    private fun staysIn(track: StoredTrack, session: Session): List<Stay> {
        val changes = track.info.timeZones
        val ends = changes.drop(1).map { it.since } + session.end
        return changes.zip(ends) { change, end ->
            val zone = zoneOf(change.name)
            val firstDay = zone.dayAt(change.since)
            Stay(zone, session.id, change.since, firstDay..maxOf(firstDay, zone.dayAt(end)))
        }
    }

    // 記録の時間

    fun sessionAt(time: Instant): Session? = sessions.firstOrNull { time in it }

    /** カメラの時計が [offset] の時刻だとみなしたとき、記録の時間に入る写真の枚数 */
    fun count(times: List<CameraTime>, offset: UtcOffset): Int =
        times.count { sessionAt(it.toInstant(offset.duration)) != null }

    /** QR コードを撮った記録。記録を始めた直後に出すので、QR の時刻（30秒の始まり）が記録の始まりより前のことがある */
    fun sessionShowingQrAt(qrTime: Instant): Session? =
        sessions.firstOrNull { it.start <= qrTime + TimeQrCode.INTERVAL && qrTime <= it.end }

    // スマートフォンの時差

    fun phoneOffsetAt(time: Instant, session: Session): UtcOffset {
        val staysInSession = stays.filter { it.sessionId == session.id }
        val stay = staysInSession.lastOrNull { it.start <= time } ?: staysInSession.first()
        return stay.zone.offsetAt(time)
    }

    /** カメラの日付の前後1日の記録から分かる、その日のスマートフォンの時差。移動日は2つ以上になる */
    fun phoneOffsetsAround(day: Long): List<UtcOffset> =
        stays.filter { it.distanceTo(day) <= 1 }.map { it.zone.offsetOn(day) }.distinct()

    /** 撮影した日の、スマートフォンの時差。移動日は1つに決まらないので null */
    fun phoneOffsetOn(day: Long): UtcOffset? = phoneOffsetsAround(day).singleOrNull()

    /** 端末にあるすべての記録に出てきた、スマートフォンの時差 */
    val allPhoneOffsets: List<UtcOffset>
        get() = stays.flatMap { stay -> stay.ends().map { stay.zone.offsetOn(it) } }.distinct()

    /** その日にその時差だった地域。なければ、ほかの日にその時差だった地域（夏時間が切り替わったときなど） */
    fun placeWith(offset: UtcOffset, day: Long): Place? {
        val nearest = stays.sortedBy { it.distanceTo(day) }
        val places = nearest.map { it.zone to day } + nearest.flatMap { stay -> stay.ends().map { stay.zone to it } }
        return places.firstOrNull { (zone, day) -> zone.offsetOn(day) == offset }
            ?.let { (zone, day) -> Place(zone, zone.rules.isDaylightSavings(zone.noonOf(day))) }
    }

    private fun Stay.ends() = listOf(days.first, days.last)
}

/** 端末のタイムゾーンの一覧は OS の更新で変わるので、知らない名前なら UTC とみなす */
private fun zoneOf(name: String): ZoneId = try {
    ZoneId.of(name)
} catch (_: DateTimeException) {
    ZoneId.of("GMT")
}

private fun ZoneId.dayAt(time: Instant): Long = time.atZone(this).toLocalDate().toEpochDay()

private fun ZoneId.noonOf(day: Long): Instant =
    LocalDate.ofEpochDay(day).atTime(LocalTime.NOON).atZone(this).toInstant()

private fun ZoneId.offsetAt(time: Instant) = UtcOffset(rules.getOffset(time).totalSeconds / 60)

/** 夏時間は夜中に切り替わるので、正午の時差をその日の時差とする */
private fun ZoneId.offsetOn(day: Long): UtcOffset = offsetAt(noonOf(day))
