package jp.photlas.recording.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.json.Json

/** Spec#164（3.7）: 前の版が保存した記録を、アプリを更新しても読めることのテスト。期待する文字は書き換えない */
class SavedRecordFormatTest {
    @Test
    fun trackPoint_savedByFirstVersion_canBeRead() {
        val saved = """{"time":1798275601234,"latitude":35.681236,"longitude":139.767125,"accuracyMeters":5.0}"""

        assertEquals(pointAt(1.234), Json.decodeFromString(TrackPoint.serializer(), saved))
        assertEquals(saved, Json.encodeToString(TrackPoint.serializer(), pointAt(1.234)))
    }

    @Test
    fun sessionInfo_savedByFirstVersion_canBeRead() {
        // Given
        val saved = """{"startedAt":1798275600000,"timeZones":[{"since":1798275600000,"name":"Asia/Tokyo"},""" +
            """{"since":1798275700000,"name":"Asia/Taipei"}],"endedAt":1798275900000,"endReason":"MANUAL"}"""
        val info = sessionStartedAt().movedToTimeZone("Asia/Taipei", at(100)).ended(at(300), EndReason.MANUAL)

        // When / Then
        assertEquals(info, Json.decodeFromString(SessionInfo.serializer(), saved))
        assertEquals(saved, Json.encodeToString(SessionInfo.serializer(), info))
    }

    @Test
    fun endReason_names_areNotChanged() {
        assertEquals(
            listOf(
                "MANUAL", "TIME_LIMIT", "BATTERY", "INTERRUPTED", "CANNOT_SAVE", "LOCATION_SETTINGS_CHANGED",
                "SIMULATED_LOCATION",
            ),
            EndReason.entries.map { it.name },
        )
    }
}
