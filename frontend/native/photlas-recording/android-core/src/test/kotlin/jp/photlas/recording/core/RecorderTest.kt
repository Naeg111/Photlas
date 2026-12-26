package jp.photlas.recording.core

import java.io.File
import java.time.Duration
import java.time.Instant
import jp.photlas.recording.core.matching.CameraRecord
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.jupiter.api.io.TempDir

/** Spec#164: 記録の開始・停止・途切れの判定のテスト */
class RecorderTest {
    @TempDir
    lateinit var root: File
    private val keys = FakeParentKeyVault()
    private val device = FakeDevice()
    private val tracking = FakeTracking()
    private val login = FakeLogin()
    private val announcer = FakeAnnouncer()

    private fun makeStore() = TrackStore(File(root, "records"), keys, ::JdbcRecordDatabase)

    /** 呼ぶたびに作り直すと、アプリを起動し直したのと同じになる */
    private fun makeRecorder(store: TrackStore = makeStore()): Recorder {
        if (!store.isExplained) store.markExplained()
        val notices = NoticeBoard(File(root, "notices.json"))
        return Recorder(RecordingLimits(), Recorder.Dependencies(store, notices, tracking, device, login, announcer))
    }

    private fun makeRecording(store: TrackStore = makeStore()): Recorder =
        makeRecorder(store).also { assertNull(it.start()) }

    /** @param delaySeconds 測ってから届くまでにかかった時間 */
    private fun Recorder.deliver(
        latitude: Double = 35.0,
        accuracyMeters: Double = 5.0,
        isMock: Boolean = false,
        delaySeconds: Long = 0,
    ) = receive(LocationFix(latitude, longitude = 139.0, accuracyMeters, isMock, device.uptime.minusSeconds(delaySeconds)))

    private fun savedTracks() = makeStore().sessions()
    private fun savedPoints() = makeStore().run { points(sessions().last().id) }

    private fun assertEnded(reason: EndReason, time: Instant) {
        val info = savedTracks().last().info
        assertEquals(reason, info.endReason)
        assertEquals(time, info.endedAt)
        assertFalse(tracking.isRunning)
    }

    // 開始

    @Test
    fun start_allConditionsMet_beginsTrackingAndSavesSession() {
        // When
        val recorder = makeRecording()

        // Then
        assertTrue(tracking.isRunning)
        assertEquals(RecordingStatus(isRecording = true, elapsed = Duration.ZERO, pointCount = 0), recorder.status)
        val info = savedTracks().single().info
        assertEquals(at(0), info.startedAt)
        assertEquals(listOf("Asia/Tokyo"), info.timeZones.map { it.name })
        assertNull(info.endedAt)
    }

    @Test
    fun start_conditionNotMet_refusesWithReasonAndSavesNothing() {
        val cases: List<Pair<RecordingRefusal, () -> Unit>> = listOf(
            RecordingRefusal.NOT_LOGGED_IN to { login.isLoggedIn = false },
            RecordingRefusal.CANNOT_SAVE to { login.isLoggedIn = null },
            RecordingRefusal.LOCATION_DENIED to { device.locationAccess = LocationAccess.DENIED },
            RecordingRefusal.PRECISE_LOCATION_OFF to { device.locationAccess = LocationAccess.APPROXIMATE },
            RecordingRefusal.LOCATION_OFF to { device.locationAccess = LocationAccess.TURNED_OFF },
            RecordingRefusal.NOTIFICATIONS_OFF to { device.canShowNotifications = false },
            RecordingRefusal.BATTERY_LOW to { device.battery = BatteryState(percent = 20, isCharging = false) },
            RecordingRefusal.STORAGE_LOW to { device.freeBytes = 1_000_000 },
        )
        for ((refusal, arrange) in cases) {
            // Given
            login.isLoggedIn = true
            device.locationAccess = LocationAccess.PRECISE
            device.canShowNotifications = true
            device.battery = BatteryState(percent = 80, isCharging = false)
            device.freeBytes = 1_000_000_000
            arrange()

            // When / Then
            assertEquals(refusal, makeRecorder().start())
            assertFalse(tracking.isRunning)
            assertEquals(emptyList(), savedTracks())
        }
    }

    @Test
    fun start_explanationNotShown_refuses() {
        // Given
        val store = makeStore()
        val recorder = makeRecorder(store)
        store.eraseEverything()

        // When / Then
        assertEquals(RecordingRefusal.NOT_EXPLAINED, recorder.start())
    }

    @Test
    fun start_lowBatteryButCharging_begins() {
        device.battery = BatteryState(percent = 5, isCharging = true)

        assertNull(makeRecorder().start())
    }

    @Test
    fun start_whileRecording_refusesAndKeepsRecording() {
        val recorder = makeRecording()

        assertEquals(RecordingRefusal.ALREADY_RECORDING, recorder.start())
        assertTrue(tracking.isRunning)
        assertEquals(1, savedTracks().size)
    }

    @Test
    fun start_keystoreBroken_refusesBecauseItCannotSave() {
        val recorder = makeRecorder()
        keys.isBroken = true

        assertEquals(RecordingRefusal.CANNOT_SAVE, recorder.start())
        assertFalse(tracking.isRunning)
    }

    @Test
    fun start_trackingRefusedBySystem_refusesAndLeavesNoSession() {
        // Given
        val recorder = makeRecorder()
        tracking.canBegin = false

        // When / Then: 始まっていない記録を残すと、次に開いたときに「途中で停止しました」と出てしまう
        assertEquals(RecordingRefusal.CANNOT_SAVE, recorder.start())
        assertFalse(recorder.status.isRecording)
        assertEquals(emptyList(), savedTracks())
    }

    // 記録点の保存

    @Test
    fun receive_movedTenMetersOrOneMinutePassed_savesPoint() {
        // Given
        val recorder = makeRecording()
        val nineMeters = 9 / 111_195.0
        val elevenMeters = 11 / 111_195.0

        // When
        device.advance(1); recorder.deliver()
        device.advance(1); recorder.deliver(latitude = 35 + nineMeters)
        device.advance(1); recorder.deliver(latitude = 35 + elevenMeters)
        device.advance(59); recorder.deliver(latitude = 35 + elevenMeters)
        device.advance(1); recorder.deliver(latitude = 35 + elevenMeters)

        // Then
        assertEquals(listOf(at(1), at(3), at(63)), savedPoints().map { it.time })
        assertEquals(3, recorder.status.pointCount)
    }

    @Test
    fun receive_olderThanStart_isDiscarded() {
        // Given
        val recorder = makeRecording()

        // When: OS が前に取っておいた位置が、始めてすぐに届く
        recorder.deliver(delaySeconds = 5)

        // Then
        assertEquals(emptyList(), savedPoints())
    }

    /** 記録の始まりと終わり・時刻合わせ用の QR コードと同じ、端末の時計にそろえる（Spec#165 の 2026-12-27 No.3） */
    @Test
    fun receive_deviceClockIsWrong_savesTimeOfDeviceClock() {
        // Given: 端末の時計が10分進んでいる
        device.now = at(600)
        val recorder = makeRecording()
        device.advance(5)

        // When
        recorder.deliver()

        // Then
        assertEquals(listOf(at(605)), savedPoints().map { it.time })
    }

    @Test
    fun receive_oldLocationWhileDeviceClockIsBehind_isDiscarded() {
        // Given: 端末の時計が10分遅れている
        device.now = at(-600)
        val recorder = makeRecording()

        // When: 始める5秒前に測った位置が届く
        recorder.deliver(delaySeconds = 5)

        // Then
        assertEquals(emptyList(), savedPoints())
    }

    @Test
    fun receive_deliveredLate_savesTimeWhenMeasured() {
        val recorder = makeRecording()
        device.advance(30)

        recorder.deliver(delaySeconds = 20)

        assertEquals(listOf(at(10)), savedPoints().map { it.time })
    }

    @Test
    fun receive_clockSetBack_keepsSaving() {
        // Given
        val recorder = makeRecording()
        device.advance(10); recorder.deliver()

        // When: 端末の時計を2時間戻した
        device.now = device.now.minusSeconds(7_200)
        recorder.deliver()

        // Then
        assertEquals(2, savedPoints().size)
    }

    @Test
    fun receive_lowAccuracy_isSaved() {
        val recorder = makeRecording()

        recorder.deliver(accuracyMeters = 100.0)

        assertEquals(listOf(100.0), savedPoints().map { it.accuracyMeters })
    }

    @Test
    fun receive_timeZoneChanged_keepsTimeAndNewZone() {
        // Given
        val recorder = makeRecording()

        // When
        device.advance(100)
        device.timeZoneName = "Asia/Taipei"
        recorder.deliver()
        device.advance(100)
        recorder.deliver()

        // Then
        assertEquals(
            listOf(ZoneChange(at(0), "Asia/Tokyo"), ZoneChange(at(100), "Asia/Taipei")),
            savedTracks().single().info.timeZones,
        )
    }

    // 停止

    @Test
    fun stop_byUser_endsNowWithoutNotice() {
        // Given
        val recorder = makeRecording()
        device.advance(90)

        // When
        recorder.stop()

        // Then
        assertEnded(EndReason.MANUAL, at(90))
        assertEquals(emptyList(), announcer.announced.toList())
        assertEquals(emptyList(), recorder.takeNotices())
        assertFalse(recorder.status.isRecording)
    }

    @Test
    fun receive_twelveHoursPassedByElapsedTime_endsAtStartPlusTwelveHours() {
        // Given: 途中で端末の時計を2時間戻しても、経過時間で数える
        val recorder = makeRecording()
        device.advance(TWELVE_HOURS - 1)
        recorder.deliver()
        assertTrue(recorder.status.isRecording)
        device.now = device.now.minusSeconds(7_200)

        // When
        device.advance(6)
        recorder.deliver()

        // Then
        assertEnded(EndReason.TIME_LIMIT, at(TWELVE_HOURS))
        assertEquals(1, savedPoints().size)
        assertEquals(listOf(RecordingNotice.TIME_LIMIT), announcer.announced.toList())
    }

    @Test
    fun batteryDidChange_atTwentyPercent_ends() {
        // Given
        val recorder = makeRecording()
        device.advance(10)
        device.battery = BatteryState(percent = 21, isCharging = false)
        recorder.batteryDidChange()
        assertTrue(recorder.status.isRecording)

        // When
        device.battery = BatteryState(percent = 20, isCharging = false)
        recorder.batteryDidChange()

        // Then
        assertEnded(EndReason.BATTERY, at(10))
        assertEquals(listOf(RecordingNotice.BATTERY), announcer.announced.toList())
    }

    @Test
    fun batteryDidChange_unpluggedAtLowLevel_endsOnlyAfterUnplugged() {
        // Given
        val recorder = makeRecording()
        device.battery = BatteryState(percent = 10, isCharging = true)
        recorder.batteryDidChange()
        assertTrue(recorder.status.isRecording)

        // When
        device.battery = BatteryState(percent = 10, isCharging = false)
        recorder.batteryDidChange()

        // Then
        assertEnded(EndReason.BATTERY, at(0))
    }

    @Test
    fun batteryDidChange_levelUnknown_keepsRecording() {
        val recorder = makeRecording()
        device.battery = BatteryState(percent = null, isCharging = false)

        recorder.batteryDidChange()

        assertTrue(recorder.status.isRecording)
    }

    @Test
    fun locationAccessDidChange_noLongerPrecise_ends() {
        for (access in listOf(LocationAccess.DENIED, LocationAccess.APPROXIMATE, LocationAccess.TURNED_OFF)) {
            // Given
            device.locationAccess = LocationAccess.PRECISE
            val recorder = makeRecording()
            recorder.locationAccessDidChange()
            assertTrue(recorder.status.isRecording)

            // When
            device.locationAccess = access
            recorder.locationAccessDidChange()

            // Then
            assertEnded(EndReason.LOCATION_SETTINGS_CHANGED, at(0))
        }
        assertEquals(List(3) { RecordingNotice.LOCATION_SETTINGS_CHANGED }, announcer.announced.toList())
    }

    @Test
    fun receive_onlyMockForOneMinute_endsWithoutSavingThem() {
        // Given
        val recorder = makeRecording()
        recorder.deliver()
        device.advance(5); recorder.deliver(latitude = 48.0, isMock = true)
        device.advance(59); recorder.deliver(latitude = 48.0, isMock = true)
        assertTrue(recorder.status.isRecording)

        // When
        device.advance(1); recorder.deliver(latitude = 48.0, isMock = true)

        // Then
        assertEnded(EndReason.SIMULATED_LOCATION, at(65))
        assertEquals(listOf(35.0), savedPoints().map { it.latitude })
    }

    @Test
    fun receive_genuineBetweenMocks_keepsRecording() {
        val recorder = makeRecording()

        repeat(5) {
            device.advance(50); recorder.deliver(isMock = true)
            device.advance(5); recorder.deliver()
        }

        assertTrue(recorder.status.isRecording)
    }

    @Test
    fun receive_cannotSave_endsAndSavesReasonLater() {
        // Given: ほかの書き込みを止めておき、保存できないようにする
        val recorder = makeRecording()
        val blocker = JdbcRecordDatabase(File(root, "records/records.sqlite"))
        blocker.execute("BEGIN IMMEDIATE")

        // When
        device.advance(5)
        recorder.deliver()

        // Then
        assertFalse(recorder.status.isRecording)
        assertEquals(listOf(RecordingNotice.CANNOT_SAVE), announcer.announced.toList())

        // When: 保存できるようになってから、アプリを開いた
        blocker.execute("ROLLBACK")
        blocker.close()
        device.advance(600)
        recorder.appDidOpen()

        // Then: 「途切れ」にはならない
        assertEnded(EndReason.CANNOT_SAVE, at(5))
        assertEquals(listOf(RecordingNotice.CANNOT_SAVE), recorder.takeNotices())
    }

    // 知らせ

    @Test
    fun takeNotices_severalStops_returnsEachOnceAndForgets() {
        // Given
        repeat(2) {
            val recorder = makeRecording()
            device.battery = BatteryState(percent = 10, isCharging = false)
            recorder.batteryDidChange()
            device.battery = BatteryState(percent = 80, isCharging = false)
        }

        // When / Then: 起動し直しても残っている
        assertEquals(listOf(RecordingNotice.BATTERY), makeRecorder().takeNotices())
        assertEquals(emptyList(), makeRecorder().takeNotices())
    }

    @Test
    fun takeNotices_alreadyShownByNotification_isNotShownAgain() {
        // Given
        val recorder = makeRecording()
        announcer.canDeliver = true

        // When
        device.battery = BatteryState(percent = 10, isCharging = false)
        recorder.batteryDidChange()

        // Then
        assertEquals(emptyList(), recorder.takeNotices())
    }

    // 途切れ

    @Test
    fun appDidOpen_unfinishedSession_endsAtLastPointAsInterrupted() {
        // Given: 記録中にアプリが終了した
        val recorder = makeRecording()
        device.advance(30); recorder.deliver()
        device.advance(3_600)

        // When
        val relaunched = makeRecorder()
        relaunched.appDidOpen()

        // Then
        val info = savedTracks().single().info
        assertEquals(EndReason.INTERRUPTED, info.endReason)
        assertEquals(at(30), info.endedAt)
        assertEquals(listOf(RecordingNotice.INTERRUPTED), relaunched.takeNotices())
        assertEquals(emptyList(), announcer.announced.toList())
    }

    @Test
    fun appDidOpen_unfinishedSessionWithoutPoints_endsAtStart() {
        makeRecording()
        device.advance(3_600)

        makeRecorder().appDidOpen()

        assertEquals(at(0), savedTracks().single().info.endedAt)
    }

    @Test
    fun appDidOpen_whileRecording_keepsRecording() {
        val recorder = makeRecording()

        recorder.appDidOpen()

        assertTrue(recorder.status.isRecording)
        assertNull(savedTracks().single().info.endedAt)
    }

    @Test
    fun trackingDidStop_removedFromRecentApps_endsAtLastPointAndTellsOnNextOpen() {
        // Given
        val recorder = makeRecording()
        device.advance(30); recorder.deliver()
        device.advance(20)

        // When
        recorder.trackingDidStop()

        // Then: 通知は出さず、次にアプリを開いたときに知らせる
        assertEnded(EndReason.INTERRUPTED, at(30))
        assertEquals(emptyList(), announcer.announced.toList())
        assertEquals(listOf(RecordingNotice.INTERRUPTED), recorder.takeNotices())
    }

    @Test
    fun trackingDidStop_notRecording_doesNothing() {
        val recorder = makeRecording()
        recorder.stop()

        recorder.trackingDidStop()

        assertEnded(EndReason.MANUAL, at(0))
        assertEquals(emptyList(), recorder.takeNotices())
    }

    // 30日を過ぎた記録・読めない記録

    @Test
    fun appDidOpen_thirtyDaysPassed_deletesOnlyOldOnes() {
        // Given
        makeRecording().stop()
        device.advance(ONE_DAY)
        makeRecording().stop()

        // When / Then
        device.advance(29 * ONE_DAY)
        makeRecorder().appDidOpen()
        assertEquals(2, savedTracks().size)
        device.advance(1)
        makeRecorder().appDidOpen()
        assertEquals(listOf(at(ONE_DAY)), savedTracks().map { it.info.startedAt })
    }

    @Test
    fun start_thirtyDaysPassed_deletesOldOnes() {
        makeRecording().stop()
        device.advance(30 * ONE_DAY + 1)

        makeRecording()

        assertEquals(1, savedTracks().size)
    }

    @Test
    fun appDidOpen_unreadableRecords_erasesAndTells() {
        // Given
        makeRecording().stop()
        keys.current = null

        // When
        val recorder = makeRecorder()
        recorder.appDidOpen()

        // Then
        assertFalse(makeStore().hasRecords)
        assertEquals(listOf(RecordingNotice.UNREADABLE), recorder.takeNotices())
        assertNull(recorder.start())
    }

    @Test
    fun appDidOpen_keystoreTemporarilyUnavailable_erasesNothing() {
        // Given
        makeRecording().stop()
        keys.isBroken = true

        // When
        val recorder = makeRecorder()
        recorder.appDidOpen()

        // Then
        keys.isBroken = false
        assertEquals(1, savedTracks().size)
        assertEquals(emptyList(), recorder.takeNotices())
    }

    // 削除

    @Test
    fun delete_finishedSession_removesOnlyThatOne() {
        makeRecording().stop()
        val recorder = makeRecording()
        val ids = savedTracks().map { it.id }

        assertFalse(recorder.delete(ids[1]), "記録中のものは、先に止めないと消せない")
        assertTrue(recorder.delete(ids[0]))
        assertEquals(listOf(ids[1]), savedTracks().map { it.id })
    }

    @Test
    fun deleteAll_whileRecording_stopsAndRemovesEverything() {
        // Given
        val recorder = makeRecording()
        recorder.deliver()

        // When
        recorder.deleteAll()

        // Then
        assertFalse(tracking.isRunning)
        assertFalse(recorder.status.isRecording)
        assertFalse(makeStore().hasRecords)
        assertNull(keys.current)
        assertEquals(emptyList(), recorder.takeNotices())
        assertTrue(makeStore().isExplained)
    }

    // ログインが終わったとき・残り物

    @Test
    fun loginDidEnd_expiredWhileRecording_stopsErasesAndTells() {
        // Given
        val store = makeStore()
        val recorder = makeRecording(store)
        recorder.deliver()

        // When: ログインの側が先に記録を消し、そのあとで知らせが届く
        store.eraseEverything()
        device.advance(5); recorder.deliver()
        recorder.loginDidEnd(isExpired = true)

        // Then
        assertFalse(tracking.isRunning)
        assertFalse(store.hasLeftovers)
        assertEquals(listOf(RecordingNotice.LOGIN_EXPIRED), recorder.takeNotices())
        assertEquals(listOf(RecordingNotice.LOGIN_EXPIRED), announcer.announced.toList())
    }

    @Test
    fun loginDidEnd_byUserOrNotRecording_erasesWithoutNotice() {
        // Given
        val recorder = makeRecording()

        // When: 記録中に自分でログアウトした
        recorder.loginDidEnd(isExpired = false)

        // Then
        assertFalse(tracking.isRunning)
        assertFalse(makeStore().hasLeftovers)

        // When: 記録していないときに、ログインが切れた
        recorder.loginDidEnd(isExpired = true)

        // Then
        assertEquals(emptyList(), recorder.takeNotices())
    }

    @Test
    fun appDidOpen_leftoversWithoutLogin_erasesThem() {
        // Given: ログアウトの途中でアプリが落ちた
        makeRecording().stop()
        val recorder = makeRecorder()
        login.isLoggedIn = false

        // When
        recorder.appDidOpen()

        // Then
        assertFalse(makeStore().hasLeftovers)
    }

    @Test
    fun appDidOpen_loginUnknown_erasesNothing() {
        makeRecording().stop()
        val recorder = makeRecorder()
        login.isLoggedIn = null

        recorder.appDidOpen()

        assertEquals(1, savedTracks().size)
    }

    // 一覧と、変わったことの知らせ

    @Test
    fun summaries_whileRecording_showsElapsedTimeAndNoLocation() {
        // Given
        val recorder = makeRecording()
        recorder.deliver(latitude = 35.681236)
        device.advance(60)

        // When
        val summary = recorder.summaries().single()

        // Then
        assertEquals(
            TrackSummary(
                id = 1, startedAt = at(0), timeZoneName = "Asia/Tokyo", duration = Duration.ofSeconds(60),
                pointCount = 1, endReason = null,
            ),
            summary,
        )
        assertFalse("35.68" in summary.toString())
    }

    @Test
    fun summaries_finishedSession_showsDurationUntilEnd() {
        val recorder = makeRecording()
        device.advance(90)
        recorder.stop()
        device.advance(600)

        val summary = assertNotNull(recorder.summaries().singleOrNull())

        assertEquals(Duration.ofSeconds(90), summary.duration)
        assertEquals(EndReason.MANUAL, summary.endReason)
    }

    @Test
    fun onChange_startedOrStopped_isCalled() {
        // Given
        val recorder = makeRecorder()
        var changes = 0
        recorder.onChange = { changes += 1 }

        // When / Then
        recorder.start()
        assertEquals(1, changes)
        recorder.stop()
        assertEquals(2, changes)
    }

    private companion object {
        const val TWELVE_HOURS = 12L * 60 * 60
        const val ONE_DAY = 24L * 60 * 60
    }

    @Test
    fun appDidOpen_cameraRecordsUnusedForThirtyDays_deletesOnlyOldOnes() {
        // Given: カメラの記録（Spec#165）は、最後に使ってから30日で消す
        val store = makeStore()
        val old = confirmedRecord(phone = 8, camera = 9, usedAt = at(0))
        val recent = confirmedRecord(phone = 9, camera = 9, usedAt = at(2))
        for (record in listOf(old, recent)) store.save(record, replacing = emptyList())
        device.advance(30 * 24 * 60 * 60L + 1)

        // When
        makeRecorder(store).appDidOpen()

        // Then
        assertEquals(listOf<CameraRecord>(recent), store.cameraRecords().map { it.record })
    }
}
