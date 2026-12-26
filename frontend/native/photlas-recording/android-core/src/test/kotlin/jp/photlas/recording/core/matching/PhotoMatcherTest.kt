package jp.photlas.recording.core.matching

import java.io.File
import jp.photlas.recording.core.EndReason
import jp.photlas.recording.core.FakeParentKeyVault
import jp.photlas.recording.core.JdbcRecordDatabase
import jp.photlas.recording.core.SessionInfo
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.at
import jp.photlas.recording.core.camera
import jp.photlas.recording.core.confirmedRecord
import jp.photlas.recording.core.hours
import jp.photlas.recording.core.pointAt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.jupiter.api.io.TempDir

/** Spec#165: 写真を選んだ回ごとの決まり・選び直し・「写真を追加」のテスト。時刻は 2026-12-26 18:00（日本時間）から数える */
class PhotoMatcherTest {
    @TempDir
    lateinit var root: File
    private val store by lazy { TrackStore(File(root, "records"), FakeParentKeyVault(), ::JdbcRecordDatabase) }
    private val matcher by lazy { PhotoMatcher(store, now = { at(100_000) }) }

    // 準備

    private fun endedSession(info: SessionInfo) = info.ended(at(10_800), EndReason.MANUAL)

    /** 台北で3時間の記録。1分ごとに北へ進む */
    private fun recordTaipei() {
        val id = store.createSession(endedSession(SessionInfo.start(at(0), "Asia/Taipei")))
        for (minute in 0..180) store.append(pointAt(minute * 60, 25 + minute * 0.0001, 121.0), id)
    }

    private fun saveConfirmed(phone: Int, camera: Int) = store.save(confirmedRecord(phone, camera), replacing = emptyList())

    /** 時計を [clock] 時間の時差に合わせたカメラで、記録の [seconds] 秒目に撮った写真 */
    private fun photo(seconds: Long, clock: Int, offset: Int? = null) =
        PhotoDetails(camera("A"), CameraTime(at(seconds).epochSecond + clock * 3_600), offset?.let { hours(it) })

    private fun MatchStep.result() = assertIs<MatchStep.Done>(this, "質問が出た").result
    private fun MatchStep.question() = assertIs<MatchStep.Question>(this, "質問が出ない").question
    private fun ClockQuestion.optionId(hours: Int) = options.first { it.offset == hours(hours) }.id

    private fun assertRefused(work: () -> MatchStep) {
        assertFailsWith<UnknownIdException> { work() }
    }

    // 番号

    @Test
    fun match_unknownPhotoId_isRefused() {
        recordTaipei()
        assertRefused { matcher.match(listOf("/storage/emulated/0/DCIM/photo.jpg")) }
    }

    @Test
    fun answer_unknownOption_isRefusedAndQuestionStays() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 9, camera = 9)
        val ids = matcher.add(listOf(photo(3_600, clock = 9)))
        val asked = matcher.match(ids).question()

        // When / Then
        assertRefused { matcher.answer(asked.id, "480") }
        assertRefused { matcher.answer("other", asked.options[0].id) }
        assertEquals(asked, matcher.match(ids).question())
    }

    // 質問は、選んだ回ごとに1回まで

    @Test
    fun match_calledAgainAfterAnswer_reusesAnswer() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 9, camera = 9)
        val ids = matcher.add(listOf(photo(3_600, clock = 9)))
        val asked = matcher.match(ids).question()
        val first = matcher.answer(asked.id, asked.options[0].id).result()

        // When
        val second = matcher.match(ids).result()

        // Then
        assertEquals(first.matched, second.matched)
        assertEquals(1, first.matched.size)
    }

    @Test
    fun match_calledAgainAfterDeclining_doesNotAskUntilNextPick() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 9, camera = 9)
        val ids = matcher.add(listOf(photo(3_600, clock = 9), photo(3_700, clock = 9)))
        val asked = matcher.match(ids.take(1)).question()
        assertEquals(ids.take(1), matcher.answer(asked.id, null).result().unmatchedIds)

        // When / Then: 同じ回では、残りの写真を渡しても聞かない
        assertEquals(ids.drop(1), matcher.match(ids.drop(1)).result().unmatchedIds)

        // When / Then: 選び直せば、もう一度聞く
        val picked = matcher.add(listOf(photo(3_600, clock = 9)))
        assertEquals(picked, matcher.match(picked).question().photoIds)
    }

    // カメラの時計の選び直し

    @Test
    fun reselect_always_changesPlacesAndOverwritesRecord() {
        // Given: いつもは日本時間のままのカメラを、台北の時刻に変えていたが、どちらでも記録に入る
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        val first = matcher.match(matcher.add(listOf(photo(5_400, clock = 8)))).result()
        val choice = first.clockChoices.single()
        assertEquals(hours(9), choice.options.single { it.isSelected }.offset)

        // When
        val second = matcher.reselect(choice.id, choice.optionId(8)).result()

        // Then
        assertEquals(25.003, first.matched[0].latitude, 0.0000001)
        assertEquals(25.009, second.matched[0].latitude, 0.0000001)
        val saved = assertIs<CameraRecord.Confirmed>(store.cameraRecords().last().record)
        assertEquals(hours(8) to hours(8), saved.phoneOffset to saved.cameraOffset)
    }

    @Test
    fun reselect_twiceInOnePick_isRefusedUntilNextPick() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        val first = matcher.match(matcher.add(listOf(photo(5_400, clock = 8)))).result()
        val choice = first.clockChoices.single()

        // When
        val second = matcher.reselect(choice.id, choice.options[0].id).result()

        // Then
        assertEquals(emptyList(), second.clockChoices)
        assertRefused { matcher.reselect(choice.id, choice.options[1].id) }

        // When / Then: 写真を足せば、また選び直せる
        val added = matcher.add(listOf(photo(5_460, clock = 8)))
        assertEquals(1, matcher.match(added).result().clockChoices.size)
    }

    @Test
    fun reselect_whileOtherQuestionIsOpen_isRefused() {
        // Given: 台北の写真は決まり、次の日のバンコクの写真で質問が出ている
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        val dayAndHalf = 36 * 3_600L
        val id = store.createSession(SessionInfo.start(at(dayAndHalf), "Asia/Bangkok").ended(at(dayAndHalf + 3_600), EndReason.MANUAL))
        store.append(pointAt(dayAndHalf), id)
        val ids = matcher.add(listOf(photo(5_400, clock = 8), photo(dayAndHalf + 60, clock = 7)))
        val choice = matcher.match(ids.take(1)).result().clockChoices.single()
        val asked = matcher.match(ids.drop(1)).question()

        // When / Then
        assertRefused { matcher.reselect(choice.id, choice.options[0].id) }
        assertEquals(asked, matcher.match(emptyList()).question())
    }

    @Test
    fun reselect_always_bringsBackPhotosLeftOutBefore() {
        // Given: 日本時間とみなすと、始めの写真が記録の前になる
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        saveConfirmed(phone = 9, camera = 9)
        val ids = matcher.add(listOf(photo(600, clock = 8), photo(5_400, clock = 8), photo(7_200, clock = 8)))
        matcher.remove(ids.drop(2))
        val asked = matcher.match(ids.take(2)).question()
        val first = matcher.answer(asked.id, asked.optionId(9)).result()
        assertEquals(ids.take(1), first.unmatchedIds)
        val choice = first.clockChoices.single()

        // When
        val second = matcher.reselect(choice.id, choice.optionId(8)).result()

        // Then: 利用者が外した写真は戻らない
        assertEquals(ids.take(2), second.matched.map { it.photoId })
        assertEquals(emptyList(), second.unmatchedIds)
    }

    @Test
    fun match_offsetFromPhoto_canBeReselected() {
        // Given: 時差の記録が古いまま、時刻だけを台北に合わせたカメラ
        recordTaipei()
        val first = matcher.match(matcher.add(listOf(photo(5_400, clock = 8, offset = 9)))).result()
        assertTrue(first.matched[0].isOffsetFromPhoto)
        val choice = first.clockChoices.single()
        assertEquals(setOf(hours(8), hours(9)), choice.options.map { it.offset }.toSet())

        // When
        val second = matcher.reselect(choice.id, choice.optionId(8)).result()

        // Then
        assertFalse(second.matched[0].isOffsetFromPhoto)
        assertEquals("2026-12-26T18:30:00", second.matched[0].takenAt.text)
    }

    @Test
    fun match_onlyOneCandidate_offersNoReselection() {
        recordTaipei()
        val ids = matcher.add(listOf(photo(3_600, clock = 8)))
        assertEquals(emptyList(), matcher.match(ids).result().clockChoices)
    }

    // 時刻合わせ用の QR コード

    /** 記録の [seconds] 秒目に写した QR。カメラの時計は、さらに [error] 秒進んでいる */
    private fun reading(seconds: Long, clock: Int, error: Long = 0): TimeQrReading {
        val qrTime = at(seconds / 30 * 30)
        return TimeQrReading(camera("A"), CameraTime(qrTime.epochSecond + 15 + clock * 3_600 + error), qrTime)
    }

    @Test
    fun match_timeQr_isNotReselectableAndCanBeHigh() {
        // Given: 2分進んだカメラ
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        val isUsable = matcher.learn(reading(60, clock = 9, error = 120))
        val ids = matcher.add(listOf(photo(5_400 + 120, clock = 9)))

        // When
        val result = matcher.match(ids).result()

        // Then
        assertTrue(isUsable)
        assertEquals(25.009, result.matched[0].latitude, 0.0000001)
        assertEquals(PlaceConfidence.HIGH, result.matched[0].confidence)
        assertEquals(emptyList(), result.clockChoices)
        assertTrue(result.usesTimeQr)
    }

    @Test
    fun learn_clockGapOutOfRange_isNotUsedNorSaved() {
        // Given: 電池が切れて、2000年に戻ったカメラ
        recordTaipei()
        val takenAt = assertNotNull(CameraTime.ofExif("2000:01:01 00:10:00"))

        // When
        val isUsable = matcher.learn(TimeQrReading(camera("A"), takenAt, qrTime = at(0)))

        // Then
        assertFalse(isUsable)
        assertEquals(emptyList(), store.cameraRecords())
    }

    @Test
    fun learn_thenStopPosting_isUsedNextTime() {
        // Given
        recordTaipei()
        matcher.learn(reading(60, clock = 9))
        matcher.reset()

        // When
        val ids = matcher.add(listOf(photo(3_600, clock = 9)))

        // Then
        assertTrue(matcher.match(ids).result().usesTimeQr)
    }

    // 写真を追加

    @Test
    fun match_addedPhoto_usesOffsetOfListedPhotosWithoutAsking() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 9, camera = 9)
        val asked = matcher.match(matcher.add(listOf(photo(3_600, clock = 9)))).question()
        matcher.answer(asked.id, asked.optionId(9))

        // When: 台北の時刻とみなす方が多く入る写真を足す
        val added = matcher.add(listOf(photo(600, clock = 8), photo(660, clock = 8)))
        val second = matcher.match(added).result()

        // Then: 質問は出ず、足した写真だけが返る
        assertEquals(emptyList(), second.matched)
        assertEquals(added, second.unmatchedIds)
    }

    @Test
    fun match_onlyTimeQrAdded_rematchesListedPhotos() {
        // Given: 2分進んだカメラ
        recordTaipei()
        saveConfirmed(phone = 8, camera = 9)
        val listed = matcher.add(listOf(photo(5_400 + 120, clock = 9)))
        assertEquals(25.0092, matcher.match(listed).result().matched[0].latitude, 0.0000001)

        // When
        matcher.learn(reading(60, clock = 9, error = 120))
        matcher.add(emptyList())
        val second = matcher.match(emptyList()).result()

        // Then
        assertEquals(listed, second.matched.map { it.photoId })
        assertEquals(25.009, second.matched[0].latitude, 0.0000001)
    }

    @Test
    fun match_nothingNew_returnsNothing() {
        recordTaipei()
        matcher.match(matcher.add(listOf(photo(3_600, clock = 8))))
        assertEquals(emptyList(), matcher.match(emptyList()).result().matched)
    }

    @Test
    fun match_afterAllListedPhotosRemoved_decidesAgain() {
        // Given
        recordTaipei()
        saveConfirmed(phone = 9, camera = 9)
        val listed = matcher.add(listOf(photo(3_600, clock = 9)))
        val asked = matcher.match(listed).question()
        matcher.answer(asked.id, asked.optionId(9))
        matcher.remove(listed)

        // When: 保存した答え（日本時間）より、台北の時刻の方が多く記録に入る写真を選ぶ
        val picked = matcher.add(listOf(photo(600, clock = 8), photo(660, clock = 8)))

        // Then
        assertEquals(hours(8), matcher.match(picked).question().options.first().offset)
    }

    // そのほか

    @Test
    fun match_sessionWithoutPoints_leavesPhotoOut() {
        // Given: 記録の時間には入るが、位置が1つも届かなかった
        store.createSession(endedSession(SessionInfo.start(at(0), "Asia/Taipei")))
        val ids = matcher.add(listOf(photo(3_600, clock = 8)))

        // When / Then
        assertEquals(ids, matcher.match(ids).result().unmatchedIds)
    }

    @Test
    fun match_photoWithoutTakenAt_leavesItOut() {
        recordTaipei()
        val ids = matcher.add(listOf(PhotoDetails(camera("A"), takenAt = null, offset = null)))
        assertEquals(ids, matcher.match(ids).result().unmatchedIds)
    }

    @Test
    fun match_noRecordsYet_leavesPhotosOutWithoutMakingFiles() {
        val ids = matcher.add(listOf(photo(3_600, clock = 8)))
        assertEquals(ids, matcher.match(ids).result().unmatchedIds)
        assertFalse(store.hasRecords)
    }

    @Test
    fun match_removedOrReset_forgetsIds() {
        // Given
        recordTaipei()
        val ids = matcher.add(listOf(photo(3_600, clock = 8), photo(3_600, clock = 8)))

        // When / Then
        matcher.remove(ids.take(1))
        assertRefused { matcher.match(ids.take(1)) }
        matcher.reset()
        assertRefused { matcher.match(ids.drop(1)) }
    }

    @Test
    fun match_phoneMovedToOtherTimeZone_usesTimeZoneWhenTaken() {
        // Given: 記録の途中で、日本から台北へ移った
        val info = SessionInfo.start(at(0), "Asia/Tokyo").movedToTimeZone("Asia/Taipei", at(7_200))
        store.append(pointAt(0), store.createSession(endedSession(info)))
        val ids = matcher.add(listOf(photo(7_199, clock = 9, offset = 9), photo(7_200, clock = 9, offset = 9)))

        // When
        val matched = matcher.match(ids).result().matched

        // Then
        assertEquals(listOf("2026-12-26T19:59:59", "2026-12-26T19:00:00"), matched.map { it.takenAt.text })
        assertEquals(listOf(hours(9), hours(8)), matched.map { it.offset })
    }
}
