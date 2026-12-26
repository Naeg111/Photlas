package jp.photlas.recording.core.matching

import java.io.File
import java.time.Instant
import jp.photlas.recording.core.EndReason
import jp.photlas.recording.core.FakeParentKeyVault
import jp.photlas.recording.core.JdbcRecordDatabase
import jp.photlas.recording.core.SessionInfo
import jp.photlas.recording.core.TrackPoint
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.camera
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlinx.serialization.Serializable
import org.junit.jupiter.api.io.TempDir

/** Spec#165（3.2・3.3）: カメラの時計がどの時刻かの決め方。iOS と同じデータで確かめる */
class CameraClockCaseTest {
    @TempDir
    lateinit var root: File

    @Test
    fun match_sharedCases_matchesExpected() {
        SharedTestData.load<List<ClockCase>>("camera-clock-cases").forEachIndexed { index, case ->
            // Given
            val store = TrackStore(File(root, "$index"), FakeParentKeyVault(), ::JdbcRecordDatabase)
            case.prepare(store)
            val matcher = PhotoMatcher(store, now = { Instant.parse(case.now) })
            for (qr in case.timeQrs) matcher.learn(qr.toReading())
            val ids = matcher.add(case.photos.map { it.toDetails() })

            // When
            val result = answerQuestions(matcher, matcher.match(ids), case)

            // Then
            val matched = result.matched.associate { it.photoId to it.toExpected(result) }
            for ((id, photo) in ids zip case.photos) {
                assertEquals(case.expected[photo.id], matched[id], "${case.name} ${photo.id}")
                assertEquals(case.expected[photo.id] == null, id in result.unmatchedIds, "${case.name} ${photo.id}")
            }
            assertEquals(case.savedRecords, confirmedRecords(store), case.name)
        }
    }

    private fun answerQuestions(matcher: PhotoMatcher, first: MatchStep, case: ClockCase): MatchResult {
        var step = first
        for (expected in case.questions) {
            val question = assertIs<MatchStep.Question>(step, "質問が出ない: ${case.name}").question
            assertEquals(expected.options, question.options.map { it.toExpected() }, case.name)
            step = matcher.answer(question.id, question.options.find { it.offset.minutes == expected.answer }?.id)
        }
        return assertIs<MatchStep.Done>(step, "余計な質問が出た: ${case.name}").result
    }

    private fun confirmedRecords(store: TrackStore) =
        store.cameraRecords().map { it.record }.filterIsInstance<CameraRecord.Confirmed>()
            .map { ClockCase.Record(it.camera.model, it.phoneOffset.minutes, it.cameraOffset.minutes) }
}

@Serializable
private data class ClockCase(
    val name: String,
    val now: String,
    val sessions: List<Session>,
    val records: List<Record>,
    val timeQrs: List<TimeQr>,
    val photos: List<Photo>,
    val questions: List<Question>,
    val expected: Map<String, Expected?>,
    val savedRecords: List<Record>,
) {
    @Serializable
    data class Session(val start: String, val end: String? = null, val timeZones: List<Zone>)

    @Serializable
    data class Zone(val since: String, val name: String)

    @Serializable
    data class Record(val camera: String, val phoneOffset: Int, val cameraOffset: Int)

    @Serializable
    data class TimeQr(val camera: String, val takenAt: String, val qrTime: String)

    @Serializable
    data class Photo(val id: String, val camera: String, val takenAt: String, val offset: String? = null)

    @Serializable
    data class Option(val offset: Int, val count: Int, val timeZone: String? = null, val season: String? = null)

    @Serializable
    data class Question(val options: List<Option>, val answer: Int? = null)

    /** @property source photo は写真の時差の記録、timeQr は QR、decided はそのほか */
    @Serializable
    data class Expected(val takenAt: String, val offset: Int, val source: String)

    /** 記録の時間に入ったかだけを見るので、記録点は始めの1つだけにする */
    fun prepare(store: TrackStore) {
        for (session in sessions) {
            val start = Instant.parse(session.start)
            val moved = session.timeZones.drop(1).fold(SessionInfo.start(start, session.timeZones[0].name)) { info, zone ->
                info.movedToTimeZone(zone.name, Instant.parse(zone.since))
            }
            val id = store.createSession(session.end?.let { moved.ended(Instant.parse(it), EndReason.MANUAL) } ?: moved)
            store.append(TrackPoint(start, latitude = 35.0, longitude = 139.0, accuracyMeters = 5.0), id)
        }
        for (record in records) {
            val offsets = UtcOffset(record.phoneOffset) to UtcOffset(record.cameraOffset)
            val confirmed = CameraRecord.Confirmed(camera(record.camera), offsets.first, offsets.second, Instant.parse(now))
            store.save(confirmed, replacing = emptyList())
        }
    }
}

private fun ClockCase.TimeQr.toReading() =
    TimeQrReading(camera(camera), assertNotNull(CameraTime.ofExif(takenAt)), Instant.parse(qrTime))

private fun ClockCase.Photo.toDetails() =
    PhotoDetails(camera(camera), CameraTime.ofExif(takenAt), offset?.let { UtcOffset.ofExif(it) })

private fun ClockOption.toExpected() = ClockCase.Option(offset.minutes, photoCount, timeZoneName, season?.code)

private fun MatchedPhoto.toExpected(result: MatchResult): ClockCase.Expected {
    val source = if (isOffsetFromPhoto) "photo" else if (result.usesTimeQr) "timeQr" else "decided"
    return ClockCase.Expected(takenAt.text, offset.minutes, source)
}
