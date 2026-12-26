package jp.photlas.recording.core.matching

import jp.photlas.recording.core.hours
import kotlin.test.Test
import kotlin.test.assertEquals

/** Spec#165（3.3）: 選択肢に「日本時間」のような名前を付けられるか */
class ClockOptionTest {
    @Test
    fun regionalTimeZone_onlyRegionsHaveName() {
        fun regional(name: String?) = ClockOption("1", hours(9), name, season = null, photoCount = 1, isSelected = false).regionalTimeZone
        assertEquals("Asia/Tokyo", regional("Asia/Tokyo"))
        for (name in listOf(null, "GMT", "UTC", "Etc/GMT-9", "GMT+09:00")) assertEquals(null, regional(name), name)
    }
}
