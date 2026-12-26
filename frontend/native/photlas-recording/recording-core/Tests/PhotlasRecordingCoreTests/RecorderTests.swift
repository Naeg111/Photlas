import XCTest
@testable import PhotlasRecordingCore

/// Spec#164: 記録の開始・停止・途切れの判定のテスト
@MainActor
final class RecorderTests: XCTestCase {
    private nonisolated let folder = TemporaryFolder()
    private let keys = FakeParentKeyStore()
    private let device = FakeDevice()
    private let tracking = FakeTracking()
    private let login = FakeLogin()
    private let announcer = FakeAnnouncer()

    private let twelveHours: TimeInterval = 12 * 60 * 60
    private let oneDay: TimeInterval = 24 * 60 * 60

    override nonisolated func tearDown() {
        folder.remove()
    }

    private func makeStore() -> TrackStore { TrackStore(folder: folder.url, parentKey: keys) }

    /// 呼ぶたびに作り直すと、アプリを起動し直したのと同じになる
    private func makeRecorder(store: TrackStore? = nil, limits: RecordingLimits = .standard) throws -> Recorder {
        let store = store ?? makeStore()
        if !store.isExplained { try store.markExplained() }
        return Recorder(limits: limits, dependencies: .init(
            store: store, notices: NoticeBoard(folder: folder.url), tracking: tracking,
            device: device, login: login, announcer: announcer
        ))
    }

    private func makeRecording(store: TrackStore? = nil) throws -> Recorder {
        let recorder = try makeRecorder(store: store)
        XCTAssertNil(recorder.start())
        return recorder
    }

    /// 今の時刻の位置を届ける
    private func deliver(
        to recorder: Recorder, latitude: Double = 35, longitude: Double = 139, accuracy: Double = 5, isSimulated: Bool = false
    ) {
        recorder.receive(LocationFix(
            point: TrackPoint(time: device.now, latitude: latitude, longitude: longitude, accuracy: accuracy),
            isSimulated: isSimulated
        ))
    }

    private func savedTracks() throws -> [StoredTrack] { try makeStore().sessions() }
    private func savedPoints() throws -> [TrackPoint] { try makeStore().points(of: XCTUnwrap(savedTracks().last?.id)) }

    private func assertEnded(
        _ reason: EndReason, at time: Date, file: StaticString = #filePath, line: UInt = #line
    ) throws {
        let info = try XCTUnwrap(savedTracks().last?.info, file: file, line: line)
        XCTAssertEqual(info.endReason, reason, file: file, line: line)
        XCTAssertEqual(info.endedAt, time, file: file, line: line)
        XCTAssertFalse(tracking.isRunning, file: file, line: line)
    }

    // MARK: - 開始

    func test_start_allConditionsMet_beginsTrackingAndSavesSession() throws {
        // When
        let recorder = try makeRecording()

        // Then
        XCTAssertTrue(tracking.isRunning)
        XCTAssertEqual(recorder.status, RecordingStatus(isRecording: true, elapsed: 0, pointCount: 0))
        let info = try XCTUnwrap(savedTracks().first?.info)
        XCTAssertEqual(info.startedAt, .at(0))
        XCTAssertEqual(info.timeZones.map(\.name), ["Asia/Tokyo"])
        XCTAssertNil(info.endedAt)
    }

    func test_start_conditionNotMet_refusesWithReasonAndSavesNothing() throws {
        let cases: [(RecordingRefusal, (RecorderTests) -> Void)] = [
            (.notLoggedIn, { $0.login.state = .success(false) }),
            (.cannotSave, { $0.login.state = .failure(.unavailable) }),
            (.locationDenied, { $0.device.locationPermission = .denied }),
            (.locationDenied, { $0.device.locationPermission = .undetermined }),
            (.preciseLocationOff, { $0.device.locationPermission = .approximate }),
            (.batteryLow, { $0.device.battery = BatteryState(percent: 20, isCharging: false) }),
            (.storageLow, { $0.device.freeBytes = 1_000_000 }),
        ]
        for (refusal, arrange) in cases {
            // Given
            login.state = .success(true)
            device.locationPermission = .precise
            device.battery = BatteryState(percent: 80, isCharging: false)
            device.freeBytes = nil
            arrange(self)

            // When / Then
            XCTAssertEqual(try makeRecorder().start(), refusal)
            XCTAssertFalse(tracking.isRunning)
            XCTAssertEqual(try savedTracks(), [])
        }
    }

    func test_start_explanationNotShown_refuses() throws {
        // Given
        let store = makeStore()
        let recorder = try makeRecorder(store: store)
        try store.eraseEverything()

        // When / Then
        XCTAssertEqual(recorder.start(), .notExplained)
    }

    func test_start_lowBatteryButCharging_begins() throws {
        device.battery = BatteryState(percent: 5, isCharging: true)
        XCTAssertNil(try makeRecorder().start())
    }

    func test_start_whileRecording_refusesAndKeepsRecording() throws {
        let recorder = try makeRecording()
        XCTAssertEqual(recorder.start(), .alreadyRecording)
        XCTAssertTrue(tracking.isRunning)
        XCTAssertEqual(try savedTracks().count, 1)
    }

    func test_start_keychainBroken_refusesBecauseItCannotSave() throws {
        let recorder = try makeRecorder()
        keys.breakDown()
        XCTAssertEqual(recorder.start(), .cannotSave)
        XCTAssertFalse(tracking.isRunning)
    }

    // MARK: - 記録点の保存

    func test_receive_movedTenMetersOrOneMinutePassed_savesPoint() throws {
        // Given
        let recorder = try makeRecording()
        let nineMeters = 9 / 111_195.0
        let elevenMeters = 11 / 111_195.0

        // When
        device.advance(1); deliver(to: recorder)
        device.advance(1); deliver(to: recorder, latitude: 35 + nineMeters)
        device.advance(1); deliver(to: recorder, latitude: 35 + elevenMeters)
        device.advance(59); deliver(to: recorder, latitude: 35 + elevenMeters)
        device.advance(1); deliver(to: recorder, latitude: 35 + elevenMeters)

        // Then
        XCTAssertEqual(try savedPoints().map(\.time), [.at(1), .at(3), .at(63)])
        XCTAssertEqual(recorder.status.pointCount, 3)
    }

    func test_receive_olderThanStart_isDiscarded() throws {
        // Given
        let recorder = try makeRecording()

        // When: OS が前に取っておいた位置が、始めてすぐに届く
        recorder.receive(LocationFix(point: .at(-5), isSimulated: false))

        // Then
        XCTAssertEqual(try savedPoints(), [])
    }

    func test_receive_deliveredLate_savesTimeOfLocation() throws {
        let recorder = try makeRecording()
        device.advance(30)
        recorder.receive(LocationFix(point: .at(10), isSimulated: false))
        XCTAssertEqual(try savedPoints().map(\.time), [.at(10)])
    }

    func test_receive_lowAccuracy_isSavedButInvalidIsNot() throws {
        let recorder = try makeRecording()
        device.advance(1); deliver(to: recorder, accuracy: -1)
        device.advance(1); deliver(to: recorder, accuracy: 100)
        XCTAssertEqual(try savedPoints().map(\.accuracy), [100])
    }

    func test_receive_timeZoneChanged_keepsTimeAndNewZone() throws {
        // Given
        let recorder = try makeRecording()

        // When
        device.advance(100)
        device.timeZoneName = "Asia/Taipei"
        deliver(to: recorder)
        device.advance(100)
        deliver(to: recorder)

        // Then
        XCTAssertEqual(try savedTracks().first?.info.timeZones, [
            .init(since: .at(0), name: "Asia/Tokyo"), .init(since: .at(100), name: "Asia/Taipei"),
        ])
    }

    // MARK: - 停止

    func test_stop_byUser_endsNowWithoutNotice() throws {
        // Given
        let recorder = try makeRecording()
        device.advance(90)

        // When
        recorder.stop()

        // Then
        try assertEnded(.manual, at: .at(90))
        XCTAssertEqual(announcer.announced, [])
        XCTAssertEqual(recorder.takeNotices(), [])
        XCTAssertFalse(recorder.status.isRecording)
    }

    func test_receive_twelveHoursPassedByElapsedTime_endsAtStartPlusTwelveHours() throws {
        // Given: 途中で端末の時計を2時間戻しても、経過時間で数える
        let recorder = try makeRecording()
        device.advance(twelveHours - 1)
        deliver(to: recorder)
        XCTAssertTrue(recorder.status.isRecording)
        device.now -= 7_200

        // When
        device.advance(6)
        deliver(to: recorder)

        // Then
        try assertEnded(.timeLimit, at: .at(twelveHours))
        XCTAssertEqual(try savedPoints().count, 1)
        XCTAssertEqual(announcer.announced, [.timeLimit])
    }

    func test_batteryDidChange_atTwentyPercent_ends() throws {
        // Given
        let recorder = try makeRecording()
        device.advance(10)
        device.battery = BatteryState(percent: 21, isCharging: false)
        recorder.batteryDidChange()
        XCTAssertTrue(recorder.status.isRecording)

        // When
        device.battery = BatteryState(percent: 20, isCharging: false)
        recorder.batteryDidChange()

        // Then
        try assertEnded(.battery, at: .at(10))
        XCTAssertEqual(announcer.announced, [.battery])
    }

    func test_batteryDidChange_unpluggedAtLowLevel_endsOnlyAfterUnplugged() throws {
        // Given
        let recorder = try makeRecording()
        device.battery = BatteryState(percent: 10, isCharging: true)
        recorder.batteryDidChange()
        XCTAssertTrue(recorder.status.isRecording)

        // When
        device.battery = BatteryState(percent: 10, isCharging: false)
        recorder.batteryDidChange()

        // Then
        try assertEnded(.battery, at: .at(0))
    }

    func test_batteryDidChange_levelUnknown_keepsRecording() throws {
        let recorder = try makeRecording()
        device.battery = BatteryState(percent: nil, isCharging: false)
        recorder.batteryDidChange()
        XCTAssertTrue(recorder.status.isRecording)
    }

    func test_permissionDidChange_noLongerPrecise_ends() throws {
        for permission in [LocationPermission.denied, .approximate] {
            // Given
            device.locationPermission = .precise
            let recorder = try makeRecording()
            recorder.permissionDidChange()
            XCTAssertTrue(recorder.status.isRecording)

            // When
            device.locationPermission = permission
            recorder.permissionDidChange()

            // Then
            try assertEnded(.locationSettingsChanged, at: .at(0))
        }
        XCTAssertEqual(announcer.announced, [.locationSettingsChanged, .locationSettingsChanged])
    }

    func test_receive_onlySimulatedForOneMinute_endsWithoutSavingThem() throws {
        // Given
        let recorder = try makeRecording()
        deliver(to: recorder)
        device.advance(5); deliver(to: recorder, latitude: 48, isSimulated: true)
        device.advance(59); deliver(to: recorder, latitude: 48, isSimulated: true)
        XCTAssertTrue(recorder.status.isRecording)

        // When
        device.advance(1); deliver(to: recorder, latitude: 48, isSimulated: true)

        // Then
        try assertEnded(.simulatedLocation, at: .at(65))
        XCTAssertEqual(try savedPoints().map(\.latitude), [35])
    }

    func test_receive_genuineBetweenSimulated_keepsRecording() throws {
        let recorder = try makeRecording()
        for _ in 0..<5 {
            device.advance(50); deliver(to: recorder, isSimulated: true)
            device.advance(5); deliver(to: recorder)
        }
        XCTAssertTrue(recorder.status.isRecording)
    }

    func test_receive_cannotSave_endsAndSavesReasonLater() throws {
        // Given: ほかの書き込みを止めておき、保存できないようにする
        let recorder = try makeRecording()
        let blocker = try SQLiteDatabase(url: folder.url.appendingPathComponent("records.sqlite"))
        try blocker.execute("BEGIN IMMEDIATE")

        // When
        device.advance(5)
        deliver(to: recorder)

        // Then
        XCTAssertFalse(recorder.status.isRecording)
        XCTAssertEqual(announcer.announced, [.cannotSave])

        // When: 保存できるようになってから、アプリを開いた
        try blocker.execute("ROLLBACK")
        device.advance(600)
        recorder.appDidOpen()

        // Then: 「途切れ」にはならない
        try assertEnded(.cannotSave, at: .at(5))
        XCTAssertEqual(recorder.takeNotices(), [.cannotSave])
    }

    // MARK: - 知らせ

    func test_takeNotices_severalStops_returnsEachOnceAndForgets() throws {
        // Given
        for _ in 0..<2 {
            let recorder = try makeRecording()
            device.battery = BatteryState(percent: 10, isCharging: false)
            recorder.batteryDidChange()
            device.battery = BatteryState(percent: 80, isCharging: false)
        }

        // When / Then: 起動し直しても残っている
        XCTAssertEqual(try makeRecorder().takeNotices(), [.battery])
        XCTAssertEqual(try makeRecorder().takeNotices(), [])
    }

    func test_noticeWasDelivered_shownByNotification_isNotShownAgain() throws {
        // Given
        let recorder = try makeRecording()
        device.battery = BatteryState(percent: 10, isCharging: false)
        recorder.batteryDidChange()

        // When
        recorder.noticeWasDelivered(.battery)

        // Then
        XCTAssertEqual(recorder.takeNotices(), [])
    }

    // MARK: - 途切れ

    func test_appDidOpen_unfinishedSession_endsAtLastPointAsInterrupted() throws {
        // Given: 記録中にアプリが終了した
        let recorder = try makeRecording()
        device.advance(30); deliver(to: recorder)
        device.advance(3_600)

        // When
        let relaunched = try makeRecorder()
        relaunched.appDidOpen()

        // Then
        let info = try XCTUnwrap(savedTracks().first?.info)
        XCTAssertEqual(info.endReason, .interrupted)
        XCTAssertEqual(info.endedAt, .at(30))
        XCTAssertEqual(relaunched.takeNotices(), [.interrupted])
        XCTAssertEqual(announcer.announced, [])
    }

    func test_appDidOpen_unfinishedSessionWithoutPoints_endsAtStart() throws {
        _ = try makeRecording()
        device.advance(3_600)
        try makeRecorder().appDidOpen()
        XCTAssertEqual(try savedTracks().first?.info.endedAt, .at(0))
    }

    func test_appDidOpen_whileRecording_keepsRecording() throws {
        let recorder = try makeRecording()
        recorder.appDidOpen()
        XCTAssertTrue(recorder.status.isRecording)
        XCTAssertNil(try savedTracks().first?.info.endedAt)
    }

    // MARK: - OS に起こし直されたとき

    /// 記録中にアプリが OS に終了させられ、裏で起こし直されたところまで進める
    private func relaunchInBackground(after seconds: TimeInterval = 60) throws -> Recorder {
        let recorder = try makeRecording()
        device.advance(30); deliver(to: recorder)
        tracking.end()
        device.advance(seconds)
        device.isAppInBackground = true
        let relaunched = try makeRecorder()
        relaunched.appDidLaunch()
        return relaunched
    }

    func test_appDidLaunch_wokenByLocation_continuesSameSession() throws {
        // Given
        let recorder = try relaunchInBackground()
        XCTAssertTrue(tracking.isRunning, "起動してすぐ始めないと、OS が許可を切ってしまう")

        // When
        device.advance(3); deliver(to: recorder, latitude: 36)

        // Then
        XCTAssertEqual(try savedTracks().count, 1)
        XCTAssertEqual(try savedPoints().map(\.time), [.at(30), .at(93)])
        XCTAssertEqual(recorder.status, RecordingStatus(isRecording: true, elapsed: 93, pointCount: 2))
        recorder.appDidOpen()
        XCTAssertTrue(recorder.status.isRecording)
        XCTAssertEqual(recorder.takeNotices(), [])
    }

    func test_appDidLaunch_openedByUser_becomesInterrupted() throws {
        // Given
        let recorder = try relaunchInBackground()
        XCTAssertFalse(recorder.status.isRecording)

        // When: 位置が届く前に、画面が開いた
        device.isAppInBackground = false
        recorder.appDidOpen()
        device.advance(3); deliver(to: recorder)

        // Then
        XCTAssertFalse(recorder.status.isRecording)
        try assertEnded(.interrupted, at: .at(30))
        XCTAssertEqual(recorder.takeNotices(), [.interrupted])
    }

    func test_appDidLaunch_conditionNotMet_doesNotContinue() throws {
        let cases: [(String, (RecorderTests) -> Void)] = [
            ("最後の点から30分を過ぎた", { $0.device.advance(1_741) }),
            ("始めてから12時間を過ぎた", { $0.device.uptime += $0.twelveHours }),
            ("端末が再起動した", { $0.device.uptime = 10 }),
            ("許可が切れた", { $0.device.locationPermission = .undetermined }),
            ("ログインしていない", { $0.login.state = .success(false) }),
        ]
        for (name, arrange) in cases {
            // Given
            try makeStore().eraseRecords()
            device.uptime = 1_000
            device.now = .at(0)
            device.locationPermission = .precise
            login.state = .success(true)
            device.isAppInBackground = false
            let recorder = try makeRecording()
            device.advance(30); deliver(to: recorder)
            tracking.end()
            device.advance(60)
            arrange(self)

            // When
            try makeRecorder().appDidLaunch()

            // Then
            XCTAssertFalse(tracking.isRunning, name)
        }
    }

    func test_appDidLaunch_nothingRecorded_doesNothing() throws {
        try makeRecorder().appDidLaunch()
        XCTAssertFalse(tracking.isRunning)
    }

    // MARK: - 30日を過ぎた記録・読めない記録

    func test_appDidOpen_thirtyDaysPassed_deletesOnlyOldOnes() throws {
        // Given
        try makeRecording().stop()
        device.advance(oneDay)
        try makeRecording().stop()

        // When / Then
        device.advance(29 * oneDay)
        try makeRecorder().appDidOpen()
        XCTAssertEqual(try savedTracks().count, 2)
        device.advance(1)
        try makeRecorder().appDidOpen()
        XCTAssertEqual(try savedTracks().map(\.info.startedAt), [.at(oneDay)])
    }

    func test_start_thirtyDaysPassed_deletesOldOnes() throws {
        try makeRecording().stop()
        device.advance(30 * oneDay + 1)
        _ = try makeRecording()
        XCTAssertEqual(try savedTracks().count, 1)
    }

    func test_appDidOpen_cameraRecordsUnusedForThirtyDays_deletesOnlyOldOnes() throws {
        // Given: カメラの記録（Spec#165）は、最後に使ってから30日で消す
        let store = makeStore()
        let old = CameraRecord.confirmed(.init(camera: .test("A"), phoneOffset: .hours(8), cameraOffset: .hours(9), usedAt: .at(0)))
        let recent = CameraRecord.confirmed(.init(camera: .test("A"), phoneOffset: .hours(9), cameraOffset: .hours(9), usedAt: .at(2)))
        for record in [old, recent] { try store.save(record, replacing: []) }
        device.advance(30 * oneDay + 1)

        // When
        try makeRecorder(store: store).appDidOpen()

        // Then
        XCTAssertEqual(try store.cameraRecords().map(\.record), [recent])
    }

    func test_appDidOpen_unreadableRecords_erasesAndTells() throws {
        // Given
        try makeRecording().stop()
        keys.lose()

        // When
        let recorder = try makeRecorder()
        recorder.appDidOpen()

        // Then
        XCTAssertFalse(makeStore().hasRecords)
        XCTAssertEqual(recorder.takeNotices(), [.unreadable])
        XCTAssertNil(recorder.start())
    }

    func test_appDidOpen_keychainTemporarilyUnavailable_erasesNothing() throws {
        // Given
        try makeRecording().stop()
        keys.breakDown()

        // When
        let recorder = try makeRecorder()
        recorder.appDidOpen()

        // Then
        keys.repair()
        XCTAssertEqual(try savedTracks().count, 1)
        XCTAssertEqual(recorder.takeNotices(), [])
    }

    // MARK: - 削除

    func test_delete_finishedSession_removesOnlyThatOne() throws {
        let first = try makeRecording()
        first.stop()
        let recorder = try makeRecording()
        let ids = try savedTracks().map(\.id)

        XCTAssertFalse(try recorder.delete(ids[1]), "記録中のものは、先に止めないと消せない")
        XCTAssertTrue(try recorder.delete(ids[0]))
        XCTAssertEqual(try savedTracks().map(\.id), [ids[1]])
    }

    func test_deleteAll_whileRecording_stopsAndRemovesEverything() throws {
        // Given
        let recorder = try makeRecording()
        deliver(to: recorder)

        // When
        try recorder.deleteAll()

        // Then
        XCTAssertFalse(tracking.isRunning)
        XCTAssertFalse(recorder.status.isRecording)
        XCTAssertFalse(makeStore().hasRecords)
        XCTAssertNil(keys.current)
        XCTAssertEqual(recorder.takeNotices(), [])
        XCTAssertTrue(makeStore().isExplained)
    }

    // MARK: - ログインが終わったとき・残り物

    func test_loginDidEnd_expiredWhileRecording_stopsErasesAndTells() throws {
        // Given
        let store = makeStore()
        let recorder = try makeRecording(store: store)
        deliver(to: recorder)

        // When: ログインの側が先に記録を消し、そのあとで知らせが届く
        try store.eraseEverything()
        device.advance(5); deliver(to: recorder)
        recorder.loginDidEnd(isExpired: true)

        // Then
        XCTAssertFalse(tracking.isRunning)
        XCTAssertFalse(store.hasLeftovers)
        XCTAssertEqual(recorder.takeNotices(), [.loginExpired])
        XCTAssertEqual(announcer.announced, [.loginExpired])
    }

    func test_loginDidEnd_byUserOrNotRecording_erasesWithoutNotice() throws {
        // Given
        let recorder = try makeRecording()

        // When: 記録中に自分でログアウトした
        recorder.loginDidEnd(isExpired: false)

        // Then
        XCTAssertFalse(tracking.isRunning)
        XCTAssertFalse(makeStore().hasLeftovers)

        // When: 記録していないときに、ログインが切れた
        recorder.loginDidEnd(isExpired: true)

        // Then
        XCTAssertEqual(recorder.takeNotices(), [])
    }

    func test_appDidOpen_leftoversWithoutLogin_erasesThem() throws {
        // Given: ログアウトの途中でアプリが落ちた
        try makeRecording().stop()
        let recorder = try makeRecorder()
        login.state = .success(false)

        // When
        recorder.appDidOpen()

        // Then
        XCTAssertFalse(makeStore().hasLeftovers)
    }

    func test_appDidOpen_loginUnknown_erasesNothing() throws {
        try makeRecording().stop()
        let recorder = try makeRecorder()
        login.state = .failure(.unavailable)
        recorder.appDidOpen()
        XCTAssertEqual(try savedTracks().count, 1)
    }

    // MARK: - 一覧

    func test_summaries_always_containNoLocation() throws {
        // Given
        let recorder = try makeRecording()
        deliver(to: recorder, latitude: 35.681236, longitude: 139.767125)
        device.advance(60)

        // When
        let summary = try XCTUnwrap(recorder.summaries().first)

        // Then
        XCTAssertEqual(summary, TrackSummary(
            id: 1, startedAt: .at(0), timeZoneName: "Asia/Tokyo", duration: 60, pointCount: 1, endReason: nil
        ))
        let json = String(decoding: try JSONEncoder().encode(summary), as: UTF8.self)
        XCTAssertFalse(json.contains("35.68"))
        XCTAssertFalse(json.contains("139.76"))
    }
}
