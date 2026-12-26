package jp.photlas.recording.core.matching

import java.time.Instant
import java.util.UUID
import jp.photlas.recording.core.TrackStore

/** 照合を1回進めるあいだに使う、端末の記録 */
internal class MatchSession(private val store: TrackStore, now: Instant) {
    val timeline = PhoneTimeline(store.sessions(), now)
    val memory = CameraMemory(store, now)

    /** 点は1つずつ暗号を解くので、同じ記録を何度も読まないようにする */
    private val estimators = mutableMapOf<Long, PlaceEstimator>()

    fun rulesFor(key: PhotoGroup.Key) = ClockRules(timeline, memory, key)

    /** 写真の時計を直せる QR コードのうち、最後に撮ったもの。同じ日か、同じ記録の中で撮ったものだけを使う */
    fun usableGapFor(details: PhotoDetails): CameraRecord.ClockGap? {
        val takenAt = details.takenAt ?: return null
        return memory.clockGaps(details.camera)
            .filter { it.takenAt.day == takenAt.day || isInSameSession(it, takenAt) }
            .maxWithOrNull(compareBy({ it.qrTime }, { it.takenAt }))
    }

    private fun isInSameSession(gap: CameraRecord.ClockGap, takenAt: CameraTime): Boolean {
        val session = timeline.sessionShowingQrAt(gap.qrTime) ?: return false
        return takenAt.toInstant(gap.shift) in session
    }

    /** @return 記録の時間に入らないか、その記録に点が1つもなければ null */
    fun match(photo: ListedPhoto): MatchedPhoto? {
        val takenAt = photo.details.takenAt ?: return null
        val clock = photo.clock ?: return null
        val time = takenAt.toInstant(clock.shift)
        val session = timeline.sessionAt(time) ?: return null
        val estimator = estimators.getOrPut(session.id) { PlaceEstimator(store.points(session.id)) }
        val place = estimator.estimate(time, photo.usesTimeQr) ?: return null

        val phoneOffset = timeline.phoneOffsetAt(time, session)
        return MatchedPhoto(
            photoId = photo.id,
            latitude = place.latitude.roundedToSixDecimals(),
            longitude = place.longitude.roundedToSixDecimals(),
            confidence = place.confidence,
            takenAt = CameraTime(takenAt.seconds + (phoneOffset.duration - clock.shift).toSeconds()),
            offset = phoneOffset,
            isOffsetFromPhoto = photo.offset != null && photo.offset == photo.details.offset,
        )
    }

    /** 記録に入る写真が多い順。同じ枚数なら、もとの順のままになる */
    fun optionsOf(offsets: List<UtcOffset>, times: List<CameraTime>, selected: UtcOffset?): List<ClockOption> {
        val day = times.firstOrNull()?.day ?: 0
        val places = offsets.associateWith { timeline.placeWith(it, day) }
        val zones = places.values.mapNotNull { it?.zone }
        return offsets.map { offset ->
            val place = places[offset]
            val isSeasonNeeded = zones.count { it == place?.zone } > 1
            ClockOption(
                id = UUID.randomUUID().toString(),
                offset = offset,
                timeZoneName = place?.zone?.id,
                season = place?.takeIf { isSeasonNeeded }?.let { if (it.isDaylight) Season.SUMMER else Season.WINTER },
                photoCount = timeline.count(times, offset),
                isSelected = offset == selected,
            )
        }.sortedByDescending { it.photoCount }
    }
}

/** 約10cm の細かさにする。地図でピンを置いたときと同じ */
private fun Double.roundedToSixDecimals(): Double = Math.round(this * 1_000_000) / 1_000_000.0
