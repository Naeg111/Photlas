package jp.photlas.recording.core.matching

import java.time.Duration
import java.time.Instant
import jp.photlas.recording.core.TrackPoint
import kotlin.math.max

/**
 * 推定した撮影場所が、どのくらい当たっていそうか。
 *
 * @property code 画面側に渡す名前。`frontend/src/native/photoMatching.ts` と合わせる
 */
enum class PlaceConfidence(val code: String) {
    HIGH("high"),
    MEDIUM("medium"),
    LOW("low"),
}

internal data class EstimatedPlace(val latitude: Double, val longitude: Double, val confidence: PlaceConfidence)

/** 記録1回分の点から、写真を撮った場所を計算する（Spec#165 の 3.4・3.5） */
internal class PlaceEstimator(points: List<TrackPoint>) {
    private val points = points.sortedBy { it.time }

    /**
     * @param isClockCorrected 写真の時刻を、時刻合わせ用の QR コードで直したか
     * @return 点が1つもなければ null
     */
    fun estimate(time: Instant, isClockCorrected: Boolean): EstimatedPlace? {
        // 同じ時刻の点は「前」とみなす。ちょうど一致したことにはならないので、必ず負の数が返る
        val nextIndex = -points.binarySearch { if (it.time > time) 1 else -1 } - 1
        val previous = points.getOrNull(nextIndex - 1)
        val next = points.getOrNull(nextIndex)
        if (previous == null || next == null) {
            return (previous ?: next)?.let { it.toPlace(confidenceAtOnly(it, time)) }
        }
        val move = Move(previous, next)
        return move.placeAt(time, move.confidence(isClockCorrected))
    }

    /** 前後の片方にしか点がないときは、速さが分からないので「高」にしない */
    private fun confidenceAtOnly(point: TrackPoint, time: Instant): PlaceConfidence {
        val gap = Duration.between(point.time, time).abs()
        val isNear = gap <= Limits.LONG_GAP && point.accuracyMeters <= Limits.FAIR_ACCURACY_METERS
        return if (isNear) PlaceConfidence.MEDIUM else PlaceConfidence.LOW
    }

    /** 写真の直前と直後の点の間の動き */
    private class Move(private val previous: TrackPoint, private val next: TrackPoint) {
        private val gap = Duration.between(previous.time, next.time)
        private val distanceMeters = previous.distanceMetersTo(next)
        private val accuracyMeters = max(previous.accuracyMeters, next.accuracyMeters)
        private val speedKmPerHour = distanceMeters / gap.inSeconds() * 3.6

        fun placeAt(time: Instant, confidence: PlaceConfidence): EstimatedPlace {
            val sincePrevious = Duration.between(previous.time, time)
            val untilNext = Duration.between(time, next.time)
            if (minOf(sincePrevious, untilNext) <= Limits.SAME_TIME) {
                return (if (sincePrevious <= untilNext) previous else next).toPlace(confidence)
            }
            val ratio = sincePrevious.inSeconds() / gap.inSeconds()
            return EstimatedPlace(
                latitude = previous.latitude + (next.latitude - previous.latitude) * ratio,
                longitude = wrap(previous.longitude + wrap(next.longitude - previous.longitude) * ratio),
                confidence = confidence,
            )
        }

        fun confidence(isClockCorrected: Boolean): PlaceConfidence {
            if (speedKmPerHour > Limits.SLOW_SPEED) return PlaceConfidence.LOW
            val isClose = gap <= Limits.SHORT_GAP || distanceMeters <= Limits.SHORT_DISTANCE_METERS
            // カメラの時計は数分狂うことがあるので、QR で直していなければ、立ち止まって撮った写真だけにする
            val isTimeReliable = isClockCorrected || speedKmPerHour <= Limits.STANDING_SPEED
            return when {
                isClose && isTimeReliable && accuracyMeters <= Limits.GOOD_ACCURACY_METERS -> PlaceConfidence.HIGH
                gap <= Limits.LONG_GAP && accuracyMeters <= Limits.FAIR_ACCURACY_METERS -> PlaceConfidence.MEDIUM
                else -> PlaceConfidence.LOW
            }
        }

        private fun Duration.inSeconds(): Double = toMillis() / 1_000.0

        /** 経度を -180〜180 度に収める。180度の線をまたぐときに、地球を反対に回らないようにする */
        private fun wrap(longitude: Double): Double = when {
            longitude > 180 -> longitude - 360
            longitude < -180 -> longitude + 360
            else -> longitude
        }
    }

    /** 数値は仮の値。実機で試して見直す。iOS 版と合わせる */
    private object Limits {
        /** 記録点とほぼ同じ時刻とみなす差 */
        val SAME_TIME: Duration = Duration.ofSeconds(5)
        val SHORT_GAP: Duration = Duration.ofMinutes(1)
        val LONG_GAP: Duration = Duration.ofMinutes(5)

        /** 間が長くても、ほとんど動いていないとみなす距離 */
        const val SHORT_DISTANCE_METERS = 30.0

        /** 徒歩から自転車までの速さ（時速 km） */
        const val SLOW_SPEED = 20.0

        /** 立ち止まっていたとみなす速さ（時速 km） */
        const val STANDING_SPEED = 2.0
        const val GOOD_ACCURACY_METERS = 30.0
        const val FAIR_ACCURACY_METERS = 100.0
    }
}

private fun TrackPoint.toPlace(confidence: PlaceConfidence) = EstimatedPlace(latitude, longitude, confidence)
