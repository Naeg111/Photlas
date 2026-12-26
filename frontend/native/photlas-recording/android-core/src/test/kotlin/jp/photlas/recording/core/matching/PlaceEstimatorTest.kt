package jp.photlas.recording.core.matching

import jp.photlas.recording.core.TrackPoint
import jp.photlas.recording.core.at
import jp.photlas.recording.core.pointAt
import kotlin.math.PI
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlinx.serialization.Serializable

/** Spec#165（3.4・3.5）: 撮影場所の計算と、その確かさ。iOS と同じデータで確かめる */
class PlaceEstimatorTest {
    @Serializable
    private data class Case(
        val name: String,
        val points: List<Point>,
        val photoAt: Double,
        val isClockCorrected: Boolean,
        val expected: Expected?,
    )

    /** @property north 基準の地点から北へ何m進んだか */
    @Serializable
    private data class Point(val at: Double, val north: Double, val accuracy: Double)

    @Serializable
    private data class Expected(val north: Double, val confidence: String)

    @Test
    fun estimate_sharedCases_matchesExpected() {
        for (case in SharedTestData.load<List<Case>>("place-estimates")) {
            // Given
            val points = case.points.map {
                TrackPoint(at(it.at), BASE_LATITUDE + it.north / METERS_PER_DEGREE, BASE_LONGITUDE, it.accuracy)
            }

            // When
            val place = PlaceEstimator(points).estimate(at(case.photoAt), case.isClockCorrected)

            // Then
            assertEquals(case.expected?.confidence, place?.confidence?.code, case.name)
            if (place == null || case.expected == null) continue
            assertEquals(case.expected.north, (place.latitude - BASE_LATITUDE) * METERS_PER_DEGREE, 0.01, case.name)
            assertEquals(BASE_LONGITUDE, place.longitude, 0.000001, case.name)
        }
    }

    @Test
    fun estimate_acrossDateLine_doesNotGoAroundTheWorld() {
        // Given: 経度 180 度をまたいで、東へ進む
        val points = listOf(
            pointAt(0, latitude = -17.0, longitude = 179.9998), pointAt(20, latitude = -17.0, longitude = -179.9998),
        )

        // When
        val place = assertNotNull(PlaceEstimator(points).estimate(at(14), isClockCorrected = true))

        // Then
        assertEquals(-179.99992, place.longitude, 0.000001)
    }

    private companion object {
        const val BASE_LATITUDE = 35.0
        const val BASE_LONGITUDE = 139.0
        const val METERS_PER_DEGREE = 6_371_000 * PI / 180
    }
}
