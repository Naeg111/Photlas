import XCTest
@testable import PhotlasRecordingCore

/// Spec#165: 写真を選んだ回ごとの決まり・選び直し・「写真を追加」のテスト。時刻は 2026-12-26 18:00（日本時間）から数える
final class PhotoMatcherTests: XCTestCase {
    private let folder = TemporaryFolder()
    private lazy var store = TrackStore(folder: folder.url, parentKey: FakeParentKeyStore())
    private lazy var matcher = PhotoMatcher(store: store, now: { .at(100_000) })

    override func tearDown() {
        folder.remove()
    }

    // MARK: - 準備

    /// 台北で3時間の記録。1分ごとに北へ進む
    private func recordTaipei() throws {
        let info = SessionInfo(startedAt: .at(0), startedUptime: 0, timeZoneName: "Asia/Taipei").ended(at: .at(10_800), reason: .manual)
        let id = try store.createSession(info)
        for minute in stride(from: 0.0, through: 180, by: 1) {
            try store.append(.at(minute * 60, latitude: 25 + minute * 0.0001, longitude: 121), to: id)
        }
    }

    private func saveConfirmed(_ phone: Int, _ camera: Int) throws {
        try store.save(
            .confirmed(.init(camera: .test("A"), phoneOffset: .hours(phone), cameraOffset: .hours(camera), usedAt: .at(0))), replacing: []
        )
    }

    /// 時計を `clock` 時間の時差に合わせたカメラで、記録の `seconds` 秒目に撮った写真
    private func photo(at seconds: TimeInterval, clock: Int, offset: Int? = nil) -> PhotoDetails {
        let wall = Date.at(seconds).timeIntervalSince1970 + Double(clock) * 3_600
        return PhotoDetails(camera: .test("A"), takenAt: CameraTime(seconds: Int64(wall)), offset: offset.map(UTCOffset.hours))
    }

    private func result(_ step: MatchStep, file: StaticString = #filePath, line: UInt = #line) throws -> MatchResult {
        guard case .done(let result) = step else {
            XCTFail("質問が出た", file: file, line: line)
            throw PhotoMatcherError.unknownID
        }
        return result
    }

    private func question(_ step: MatchStep, file: StaticString = #filePath, line: UInt = #line) throws -> ClockQuestion {
        guard case .question(let question) = step else {
            XCTFail("質問が出ない", file: file, line: line)
            throw PhotoMatcherError.unknownID
        }
        return question
    }

    private func assertUnknownID(_ work: () async throws -> MatchStep, line: UInt = #line) async {
        do {
            _ = try await work()
            XCTFail("受け付けてしまった", line: line)
        } catch {
            XCTAssertEqual(error as? PhotoMatcherError, .unknownID, line: line)
        }
    }

    // MARK: - 番号

    func test_match_unknownPhotoID_isRefused() async throws {
        try recordTaipei()
        let matcher = matcher
        await assertUnknownID { try await matcher.match(["/var/mobile/photo.jpg"]) }
    }

    func test_answer_unknownOption_isRefusedAndQuestionStays() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(9, 9)
        let matcher = matcher
        let ids = await matcher.add([photo(at: 3_600, clock: 9)])
        let asked = try question(try await matcher.match(ids))

        // When / Then
        await assertUnknownID { try await matcher.answer(asked.id, with: "480") }
        await assertUnknownID { try await matcher.answer("other", with: asked.options[0].id) }
        let askedAgain = try question(try await matcher.match(ids))
        XCTAssertEqual(askedAgain, asked)
    }

    // MARK: - 質問は、選んだ回ごとに1回まで

    func test_match_calledAgainAfterAnswer_reusesAnswer() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(9, 9)
        let ids = await matcher.add([photo(at: 3_600, clock: 9)])
        let asked = try question(try await matcher.match(ids))
        let first = try result(try await matcher.answer(asked.id, with: asked.options[0].id))

        // When
        let second = try result(try await matcher.match(ids))

        // Then
        XCTAssertEqual(second.matched, first.matched)
        XCTAssertEqual(first.matched.count, 1)
    }

    func test_match_calledAgainAfterDeclining_doesNotAskUntilNextPick() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(9, 9)
        let ids = await matcher.add([photo(at: 3_600, clock: 9), photo(at: 3_700, clock: 9)])
        let asked = try question(try await matcher.match([ids[0]]))
        let declined = try result(try await matcher.answer(asked.id, with: nil))
        XCTAssertEqual(declined.unmatchedIDs, [ids[0]])

        // When / Then: 同じ回では、残りの写真を渡しても聞かない
        let rest = try result(try await matcher.match([ids[1]]))
        XCTAssertEqual(rest.unmatchedIDs, [ids[1]])

        // When / Then: 選び直せば、もう一度聞く
        let picked = await matcher.add([photo(at: 3_600, clock: 9)])
        let askedAgain = try question(try await matcher.match(picked))
        XCTAssertEqual(askedAgain.photoIDs, picked)
    }

    // MARK: - カメラの時計の選び直し

    func test_reselect_changesPlacesAndOverwritesRecord() async throws {
        // Given: いつもは日本時間のままのカメラを、台北の時刻に変えていたが、どちらでも記録に入る
        try recordTaipei()
        try saveConfirmed(8, 9)
        let ids = await matcher.add([photo(at: 5_400, clock: 8)])
        let first = try result(try await matcher.match(ids))
        let choice = try XCTUnwrap(first.clockChoices.first)
        XCTAssertEqual(choice.options.first { $0.isSelected }?.offset, .hours(9))
        let taipei = try XCTUnwrap(choice.options.first { $0.offset == .hours(8) })

        // When
        let second = try result(try await matcher.reselect(choice.id, with: taipei.id))

        // Then
        XCTAssertEqual(first.matched[0].latitude, 25.003, accuracy: 0.0000001)
        XCTAssertEqual(second.matched[0].latitude, 25.009, accuracy: 0.0000001)
        guard case .confirmed(let saved) = try store.cameraRecords().last?.record else { return XCTFail("保存されていない") }
        XCTAssertEqual(saved.phoneOffset, .hours(8))
        XCTAssertEqual(saved.cameraOffset, .hours(8))
    }

    func test_reselect_twiceInOnePick_isRefusedUntilNextPick() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(8, 9)
        let matcher = matcher
        let ids = await matcher.add([photo(at: 5_400, clock: 8)])
        let first = try result(try await matcher.match(ids))
        let choice = try XCTUnwrap(first.clockChoices.first)

        // When
        let second = try result(try await matcher.reselect(choice.id, with: choice.options[0].id))

        // Then
        XCTAssertEqual(second.clockChoices, [])
        await assertUnknownID { try await matcher.reselect(choice.id, with: choice.options[1].id) }

        // When / Then: 写真を足せば、また選び直せる
        let added = await matcher.add([photo(at: 5_460, clock: 8)])
        let again = try result(try await matcher.match(added))
        XCTAssertEqual(again.clockChoices.count, 1)
    }

    func test_reselect_bringsBackPhotosLeftOutBefore() async throws {
        // Given: 日本時間とみなすと、始めの写真が記録の前になる
        try recordTaipei()
        try saveConfirmed(8, 9)
        try saveConfirmed(9, 9)
        let ids = await matcher.add([photo(at: 600, clock: 8), photo(at: 5_400, clock: 8), photo(at: 7_200, clock: 8)])
        await matcher.remove([ids[2]])
        let asked = try question(try await matcher.match([ids[0], ids[1]]))
        let first = try result(try await matcher.answer(asked.id, with: asked.options.first { $0.offset == .hours(9) }?.id))
        XCTAssertEqual(first.unmatchedIDs, [ids[0]])
        let choice = try XCTUnwrap(first.clockChoices.first)

        // When
        let second = try result(try await matcher.reselect(choice.id, with: choice.options.first { $0.offset == .hours(8) }?.id ?? ""))

        // Then: 利用者が外した写真は戻らない
        XCTAssertEqual(second.matched.map(\.photoID), [ids[0], ids[1]])
        XCTAssertEqual(second.unmatchedIDs, [])
    }

    func test_match_offsetFromPhoto_canBeReselected() async throws {
        // Given: 時差の記録が古いまま、時刻だけを台北に合わせたカメラ
        try recordTaipei()
        let ids = await matcher.add([photo(at: 5_400, clock: 8, offset: 9)])
        let first = try result(try await matcher.match(ids))
        XCTAssertTrue(first.matched[0].isOffsetFromPhoto)
        let choice = try XCTUnwrap(first.clockChoices.first)
        XCTAssertEqual(Set(choice.options.map(\.offset)), [.hours(8), .hours(9)])

        // When
        let second = try result(try await matcher.reselect(choice.id, with: choice.options.first { $0.offset == .hours(8) }?.id ?? ""))

        // Then
        XCTAssertFalse(second.matched[0].isOffsetFromPhoto)
        XCTAssertEqual(second.matched[0].takenAt.text, "2026-12-26T18:30:00")
    }

    func test_match_onlyOneCandidate_offersNoReselection() async throws {
        try recordTaipei()
        let ids = await matcher.add([photo(at: 3_600, clock: 8)])
        let again = try result(try await matcher.match(ids))
        XCTAssertEqual(again.clockChoices, [])
    }

    // MARK: - QR

    private func reading(at seconds: TimeInterval, clock: Int, error: TimeInterval = 0) throws -> TimeQRReading {
        let qrTime = Date.at((seconds / 30).rounded(.down) * 30)
        let wall = qrTime.timeIntervalSince1970 + 15 + Double(clock) * 3_600 + error
        return TimeQRReading(camera: .test("A"), takenAt: CameraTime(seconds: Int64(wall)), qrTime: qrTime)
    }

    func test_match_timeQR_isNotReselectableAndCanBeHigh() async throws {
        // Given: 2分進んだカメラ
        try recordTaipei()
        try saveConfirmed(8, 9)
        let isUsable = try await matcher.learn(try reading(at: 60, clock: 9, error: 120))
        let ids = await matcher.add([photo(at: 5_400 + 120, clock: 9)])

        // When
        let matched = try result(try await matcher.match(ids))

        // Then
        XCTAssertTrue(isUsable)
        XCTAssertEqual(matched.matched[0].latitude, 25.009, accuracy: 0.0000001)
        XCTAssertEqual(matched.matched[0].confidence, .high)
        XCTAssertEqual(matched.clockChoices, [])
        XCTAssertTrue(matched.usesTimeQR)
    }

    func test_learn_clockGapOutOfRange_isNotUsedNorSaved() async throws {
        // Given: 電池が切れて、2000年に戻ったカメラ
        try recordTaipei()
        let broken = TimeQRReading(camera: .test("A"), takenAt: try XCTUnwrap(CameraTime(exif: "2000:01:01 00:10:00")), qrTime: .at(0))

        // When
        let isUsable = try await matcher.learn(broken)

        // Then
        XCTAssertFalse(isUsable)
        XCTAssertEqual(try store.cameraRecords().count, 0)
    }

    func test_learn_thenStopPosting_isUsedNextTime() async throws {
        // Given
        try recordTaipei()
        _ = try await matcher.learn(try reading(at: 60, clock: 9))
        await matcher.reset()

        // When
        let ids = await matcher.add([photo(at: 3_600, clock: 9)])

        // Then
        let again = try result(try await matcher.match(ids))
        XCTAssertTrue(again.usesTimeQR)
    }

    // MARK: - 写真を追加

    func test_match_addedPhoto_usesOffsetOfListedPhotosWithoutAsking() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(9, 9)
        let listed = await matcher.add([photo(at: 3_600, clock: 9)])
        let asked = try question(try await matcher.match(listed))
        _ = try await matcher.answer(asked.id, with: asked.options.first { $0.offset == .hours(9) }?.id)

        // When: 台北の時刻とみなす方が多く入る写真を足す
        let added = await matcher.add([photo(at: 600, clock: 8), photo(at: 660, clock: 8)])
        let second = try result(try await matcher.match(added))

        // Then: 質問は出ず、足した写真だけが返る
        XCTAssertEqual(second.matched, [])
        XCTAssertEqual(second.unmatchedIDs, added)
    }

    func test_match_onlyTimeQRAdded_rematchesListedPhotos() async throws {
        // Given: 2分進んだカメラ
        try recordTaipei()
        try saveConfirmed(8, 9)
        let listed = await matcher.add([photo(at: 5_400 + 120, clock: 9)])
        let first = try result(try await matcher.match(listed))
        XCTAssertEqual(first.matched[0].latitude, 25.0092, accuracy: 0.0000001)

        // When
        _ = try await matcher.learn(try reading(at: 60, clock: 9, error: 120))
        _ = await matcher.add([])
        let second = try result(try await matcher.match([]))

        // Then
        XCTAssertEqual(second.matched.map(\.photoID), listed)
        XCTAssertEqual(second.matched[0].latitude, 25.009, accuracy: 0.0000001)
    }

    func test_match_nothingNew_returnsNothing() async throws {
        try recordTaipei()
        let ids = await matcher.add([photo(at: 3_600, clock: 8)])
        _ = try await matcher.match(ids)
        let again = try result(try await matcher.match([]))
        XCTAssertEqual(again.matched, [])
    }

    func test_match_afterAllListedPhotosRemoved_decidesAgain() async throws {
        // Given
        try recordTaipei()
        try saveConfirmed(9, 9)
        let listed = await matcher.add([photo(at: 3_600, clock: 9)])
        let asked = try question(try await matcher.match(listed))
        _ = try await matcher.answer(asked.id, with: asked.options.first { $0.offset == .hours(9) }?.id)
        await matcher.remove(listed)

        // When: 保存した答え（日本時間）より、台北の時刻の方が多く記録に入る写真を選ぶ
        let picked = await matcher.add([photo(at: 600, clock: 8), photo(at: 660, clock: 8)])

        // Then
        let askedAgain = try question(try await matcher.match(picked))
        XCTAssertEqual(askedAgain.options.first?.offset, .hours(8))
    }

    // MARK: - そのほか

    func test_match_sessionWithoutPoints_leavesPhotoOut() async throws {
        // Given: 記録の時間には入るが、位置が1つも届かなかった
        let info = SessionInfo(startedAt: .at(0), startedUptime: 0, timeZoneName: "Asia/Taipei").ended(at: .at(10_800), reason: .manual)
        _ = try store.createSession(info)
        let ids = await matcher.add([photo(at: 3_600, clock: 8)])

        // When / Then
        let again = try result(try await matcher.match(ids))
        XCTAssertEqual(again.unmatchedIDs, ids)
    }

    func test_match_photoWithoutTakenAt_leavesItOut() async throws {
        try recordTaipei()
        let ids = await matcher.add([PhotoDetails(camera: .test("A"), takenAt: nil, offset: nil)])
        let again = try result(try await matcher.match(ids))
        XCTAssertEqual(again.unmatchedIDs, ids)
    }

    func test_match_noRecordsYet_leavesPhotosOutWithoutMakingFiles() async throws {
        let ids = await matcher.add([photo(at: 3_600, clock: 8)])
        let again = try result(try await matcher.match(ids))
        XCTAssertEqual(again.unmatchedIDs, ids)
        XCTAssertFalse(store.hasRecords)
    }

    func test_match_removedOrReset_forgetsIDs() async throws {
        // Given
        try recordTaipei()
        let matcher = matcher
        let ids = await matcher.add([photo(at: 3_600, clock: 8), photo(at: 3_600, clock: 8)])

        // When / Then
        await matcher.remove([ids[0]])
        await assertUnknownID { try await matcher.match([ids[0]]) }
        await matcher.reset()
        await assertUnknownID { try await matcher.match([ids[1]]) }
    }

    func test_match_phoneMovedToOtherTimeZone_usesTimeZoneWhenTaken() async throws {
        // Given: 記録の途中で、日本から台北へ移った
        let info = SessionInfo(startedAt: .at(0), startedUptime: 0, timeZoneName: "Asia/Tokyo")
            .movedToTimeZone("Asia/Taipei", at: .at(7_200)).ended(at: .at(10_800), reason: .manual)
        try store.append(.at(0), to: store.createSession(info))
        let ids = await matcher.add([photo(at: 7_199, clock: 9, offset: 9), photo(at: 7_200, clock: 9, offset: 9)])

        // When
        let matched = try result(try await matcher.match(ids)).matched

        // Then
        XCTAssertEqual(matched.map(\.takenAt.text), ["2026-12-26T19:59:59", "2026-12-26T19:00:00"])
        XCTAssertEqual(matched.map(\.offset), [.hours(9), .hours(8)])
    }
}
