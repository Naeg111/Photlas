package jp.photlas.recording.core

import jp.photlas.recording.core.matching.CameraRecord
import jp.photlas.recording.core.matching.CameraTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.json.Json

/** Spec#164（3.7）・Spec#165: 前の版が保存した記録を、アプリを更新しても読めることのテスト。期待する文字は書き換えない */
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

    /** カメラの記録（Spec#165） */
    @Test
    fun cameraRecord_savedByFirstVersion_canBeRead() {
        // Given
        val camera = """{"make":"Maker","model":"A","serialNumber":""}"""
        val cases = mapOf(
            """{"type":"confirmed","camera":$camera,"phoneOffset":480,"cameraOffset":540,"usedAt":1798275600000}""" to
                confirmedRecord(phone = 8, camera = 9),
            """{"type":"clockGap","camera":$camera,"takenAt":100,"qrTime":1798275660000,"usedAt":1798275601000}""" to
                CameraRecord.ClockGap(camera("A"), CameraTime(100), qrTime = at(60), usedAt = at(1)),
        )

        // When / Then
        for ((saved, record) in cases) {
            assertEquals(record, Json.decodeFromString(CameraRecord.serializer(), saved))
            assertEquals(saved, Json.encodeToString(CameraRecord.serializer(), record))
        }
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
