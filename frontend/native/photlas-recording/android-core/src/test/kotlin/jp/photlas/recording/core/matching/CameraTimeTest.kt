package jp.photlas.recording.core.matching

import java.time.Duration
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.serialization.Serializable

/** Spec#165: 写真に書かれた撮影日時と時差の読み方が、画面側（Spec#161）・iOS と同じになること */
class CameraTimeTest {
    @Serializable
    private data class Cases(val dateTimes: List<DateTime>, val offsets: List<Offset>)

    @Serializable
    private data class DateTime(val name: String, val value: String, val expected: String?)

    @Serializable
    private data class Offset(val value: String, val expected: Int?)

    private val cases = SharedTestData.load<Cases>("taken-at")

    @Test
    fun ofExif_sharedDateTimes_matchesScreenSide() {
        for (case in cases.dateTimes) assertEquals(case.expected, CameraTime.ofExif(case.value)?.text, case.name)
    }

    @Test
    fun ofExif_sharedOffsets_matchesScreenSide() {
        for (case in cases.offsets) assertEquals(case.expected, UtcOffset.ofExif(case.value)?.minutes, case.value)
    }

    @Test
    fun rounding_clockGap_roundsToQuarterHourWithinRange() {
        // 世界にある時差は、すべて15分の倍数
        fun round(seconds: Int) = UtcOffset.rounding(Duration.ofSeconds(seconds.toLong()))?.minutes
        assertEquals(540, round(9 * 3_600 + 135))
        assertEquals(345, round(5 * 3_600 + 45 * 60 - 400))
        assertEquals(-720, round(-(12 * 3_600 + 449)))
        assertNull(round(-(12 * 3_600 + 451)))
        assertEquals(840, round(14 * 3_600 + 449))
        assertNull(round(14 * 3_600 + 451))
    }
}
