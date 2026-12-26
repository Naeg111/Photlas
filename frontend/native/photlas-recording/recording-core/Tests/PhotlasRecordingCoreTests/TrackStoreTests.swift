import SQLite3
import XCTest
@testable import PhotlasRecordingCore

/// Spec#164: 記録の保存・暗号化・削除のテスト
final class TrackStoreTests: XCTestCase {
    private let folder = TemporaryFolder()
    private let keys = FakeParentKeyStore()

    override func tearDown() {
        folder.remove()
    }

    private func makeStore(keys: FakeParentKeyStore? = nil) -> TrackStore {
        TrackStore(folder: folder.url, parentKey: keys ?? self.keys)
    }

    private func runSQL(_ sql: String) throws {
        var handle: OpaquePointer?
        XCTAssertEqual(sqlite3_open(folder.url.appendingPathComponent("records.sqlite").path, &handle), SQLITE_OK)
        defer { sqlite3_close(handle) }
        XCTAssertEqual(sqlite3_exec(handle, sql, nil, nil, nil), SQLITE_OK)
    }

    // MARK: - 保存と暗号化

    func test_append_reopenedWithSameKey_returnsSameSessionAndPoints() throws {
        // Given
        let id = try makeStore().createSession(.started())
        let points = [TrackPoint.at(1.234), .at(61, latitude: -33.8568, longitude: 151.2153)]
        for point in points { try makeStore().append(point, to: id) }

        // When
        let reopened = makeStore()

        // Then
        XCTAssertEqual(try reopened.sessions(), [StoredTrack(id: id, info: .started(), pointCount: 2)])
        XCTAssertEqual(try reopened.points(of: id), points)
        XCTAssertEqual(try reopened.lastPoint(of: id), points.last)
    }

    func test_append_always_leavesNoPlainTextInFiles() throws {
        // Given
        let store = makeStore()

        // When
        let id = try store.createSession(.started())
        try store.append(.at(1), to: id)

        // Then
        let bytes = folder.allBytes
        XCTAssertFalse(bytes.isEmpty)
        for word in ["Asia/Tokyo", "35.681236", "139.767125", "latitude", "startedAt"] {
            XCTAssertNil(bytes.range(of: Data(word.utf8)), "\(word) が平文で残っている")
        }
        XCTAssertNil(bytes.range(of: try XCTUnwrap(keys.current)), "親の鍵がファイルに残っている")
    }

    func test_sessions_differentParentKey_throwsUnreadable() throws {
        // Given
        let id = try makeStore().createSession(.started())
        try makeStore().append(.at(1), to: id)
        let otherKeys = FakeParentKeyStore()
        try otherKeys.save(Data(repeating: 7, count: 32))

        // When / Then
        XCTAssertThrowsError(try makeStore(keys: otherKeys).sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unreadable) }
    }

    func test_sessions_copiedFromOtherSession_throwsUnreadable() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        _ = try store.createSession(.started(at: 100))
        store.close()

        // When: 別のセッションの中身を、鍵ごと写す
        try runSQL("UPDATE sessions SET (wrapped_key, body) = (SELECT wrapped_key, body FROM sessions WHERE id = 2) WHERE id = 1")

        // Then
        XCTAssertThrowsError(try makeStore().sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unreadable) }
    }

    func test_update_endedSession_keepsEndTimeAndReason() throws {
        // Given
        let store = makeStore()
        let id = try store.createSession(.started())

        // When
        try store.update(.started().ended(at: .at(300), reason: .manual), of: id)

        // Then
        let info = try XCTUnwrap(makeStore().sessions().first?.info)
        XCTAssertEqual(info.endedAt, .at(300))
        XCTAssertEqual(info.endReason, .manual)
    }

    // MARK: - カメラの記録（Spec#165）

    func test_saveCameraRecord_reopened_returnsInSavedOrder() throws {
        // Given
        let first = CameraRecord.confirmed(.init(camera: .test("A"), phoneOffset: .hours(9), cameraOffset: .hours(9), usedAt: .at(0)))
        let second = CameraRecord.clockGap(.init(camera: .test("A"), takenAt: .init(seconds: 100), qrTime: .at(60), usedAt: .at(1)))

        // When
        try makeStore().save(first, replacing: [])
        try makeStore().save(second, replacing: [])

        // Then
        XCTAssertEqual(try makeStore().cameraRecords().map(\.record), [first, second])
    }

    func test_saveCameraRecord_replacing_removesOldRecordAndItsKey() throws {
        // Given
        let store = makeStore()
        let old = CameraRecord.confirmed(.init(camera: .test("A"), phoneOffset: .hours(8), cameraOffset: .hours(9), usedAt: .at(0)))
        let new = CameraRecord.confirmed(.init(camera: .test("A"), phoneOffset: .hours(8), cameraOffset: .hours(8), usedAt: .at(1)))
        try store.save(old, replacing: [])
        let oldID = try XCTUnwrap(store.cameraRecords().first?.id)
        let oldKey = try store.wrappedKey(ofCameraRecord: oldID)

        // When
        try store.save(new, replacing: [oldID])

        // Then
        XCTAssertEqual(try store.cameraRecords().map(\.record), [new])
        XCTAssertNil(folder.allBytes.range(of: oldKey), "消した記録の鍵が残っている")
    }

    func test_saveCameraRecord_always_leavesNoPlainTextInFiles() throws {
        // Given / When
        try makeStore().save(
            .confirmed(.init(camera: .test("Secret"), phoneOffset: .hours(8), cameraOffset: .hours(9), usedAt: .at(0))), replacing: []
        )

        // Then
        for word in ["Secret", "phoneOffset", "confirmed"] {
            XCTAssertNil(folder.allBytes.range(of: Data(word.utf8)), "\(word) が平文で残っている")
        }
    }

    func test_eraseRecords_withCameraRecords_erasesThem() throws {
        // Given
        let store = makeStore()
        try store.save(.confirmed(.init(camera: .test("A"), phoneOffset: .hours(9), cameraOffset: .hours(9), usedAt: .at(0))), replacing: [])

        // When
        try store.eraseRecords()

        // Then
        XCTAssertEqual(try store.cameraRecords().map(\.record), [])
    }

    func test_open_madeByFirstVersion_keepsSessionsAndAddsCameraRecords() throws {
        // Given: カメラの記録がなかった頃（形式1）のファイル
        let store = makeStore()
        let id = try store.createSession(.started())
        try store.append(.at(1), to: id)
        store.close()
        try runSQL("DROP TABLE camera_records; PRAGMA user_version = 1")

        // When
        let reopened = makeStore()

        // Then
        XCTAssertEqual(try reopened.points(of: id), [.at(1)])
        XCTAssertEqual(try reopened.cameraRecords().map(\.record), [])
        try reopened.save(.confirmed(.init(camera: .test("A"), phoneOffset: .hours(9), cameraOffset: .hours(9), usedAt: .at(0))), replacing: [])
        XCTAssertEqual(try makeStore().cameraRecords().count, 1)
    }

    // MARK: - 読めないとき

    func test_sessions_noFileYet_returnsEmptyWithoutMakingFiles() throws {
        XCTAssertEqual(try makeStore().sessions(), [])
        XCTAssertFalse(makeStore().hasRecords)
        XCTAssertNil(keys.current)
    }

    func test_sessions_parentKeyLost_throwsUnreadable() throws {
        // Given
        _ = try makeStore().createSession(.started())
        keys.lose()

        // When / Then
        XCTAssertThrowsError(try makeStore().sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unreadable) }
    }

    func test_sessions_keychainTemporarilyUnavailable_throwsUnavailable() throws {
        // Given: 再起動したあと、まだ一度もロックを解除していないとき など
        _ = try makeStore().createSession(.started())
        keys.breakDown()

        // When / Then: 読めないだけなので、消してよい「壊れた」とは区別する
        XCTAssertThrowsError(try makeStore().sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unavailable) }
        keys.repair()
        XCTAssertEqual(try makeStore().sessions().count, 1)
    }

    func test_sessions_brokenFile_throwsUnreadable() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        store.close()
        try Data(repeating: 0x41, count: 8_192).write(to: folder.url.appendingPathComponent("records.sqlite"))

        // When / Then
        XCTAssertThrowsError(try makeStore().sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unreadable) }
    }

    func test_sessions_madeByNewerApp_throwsUnreadable() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        store.close()
        try runSQL("PRAGMA user_version = 999")

        // When / Then
        XCTAssertThrowsError(try makeStore().sessions()) { XCTAssertEqual($0 as? TrackStoreError, .unreadable) }
    }

    // MARK: - 消す

    func test_delete_oneSession_removesItsPointsAndKeyOnly() throws {
        // Given
        let store = makeStore()
        let first = try store.createSession(.started())
        let second = try store.createSession(.started(at: 100))
        try store.append(.at(1), to: first)
        try store.append(.at(101), to: second)

        // When
        try store.delete(first)

        // Then
        XCTAssertEqual(try store.sessions().map(\.id), [second])
        XCTAssertThrowsError(try store.points(of: first)) { XCTAssertEqual($0 as? TrackStoreError, .sessionNotFound) }
        XCTAssertThrowsError(try store.append(.at(2), to: first)) { XCTAssertEqual($0 as? TrackStoreError, .sessionNotFound) }
        XCTAssertEqual(try store.points(of: second), [.at(101)])
    }

    func test_delete_oneSession_overwritesItsBytesInFiles() throws {
        // Given
        let store = makeStore()
        let id = try store.createSession(.started())
        _ = try store.createSession(.started(at: 100))
        let wrappedKey = try XCTUnwrap(store.wrappedKey(of: id))
        XCTAssertNotNil(folder.allBytes.range(of: wrappedKey))

        // When
        try store.delete(id)

        // Then: 控えのファイルにも残らない
        XCTAssertNil(folder.allBytes.range(of: wrappedKey))
    }

    func test_eraseRecords_always_removesFilesAndParentKeyAndStartsOver() throws {
        // Given
        let store = makeStore()
        let id = try store.createSession(.started())
        try store.append(.at(1), to: id)
        try store.markExplained()
        let oldKey = try XCTUnwrap(keys.current)

        // When
        try store.eraseRecords()

        // Then: 説明画面の印は残る
        XCTAssertNil(keys.current)
        XCTAssertFalse(store.hasRecords)
        XCTAssertFalse(folder.fileNames.contains { $0.hasPrefix("records.sqlite") })
        XCTAssertTrue(store.isExplained)
        XCTAssertThrowsError(try store.append(.at(2), to: id)) { XCTAssertEqual($0 as? TrackStoreError, .sessionNotFound) }

        // Then: 次の記録では、新しい鍵で作り直す
        _ = try store.createSession(.started(at: 500))
        XCTAssertNotEqual(keys.current, oldKey)
        XCTAssertEqual(try store.sessions().count, 1)
    }

    func test_eraseRecords_brokenFile_canStartOver() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        keys.lose()

        // When
        try makeStore().eraseRecords()

        // Then
        XCTAssertEqual(try makeStore().sessions(), [])
    }

    func test_eraseRecords_keyCannotBeCleared_stillRemovesFiles() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        keys.breakDown()

        // When / Then: 鍵は次にアプリを開いたときに消し直せるよう、消せなかったことを伝える
        XCTAssertThrowsError(try store.eraseRecords())
        XCTAssertFalse(store.hasRecords)
        keys.repair()
        XCTAssertTrue(store.hasLeftovers)
    }

    // MARK: - 説明画面の印・残り物

    func test_eraseEverything_always_removesRecordsAndMark() throws {
        // Given
        let store = makeStore()
        _ = try store.createSession(.started())
        try store.markExplained()

        // When
        try store.eraseEverything()

        // Then
        XCTAssertFalse(store.hasRecords)
        XCTAssertFalse(makeStore().isExplained)
        XCTAssertNil(keys.current)
        XCTAssertFalse(makeStore().hasLeftovers)
    }

    func test_eraseEverything_onlyParentKeyLeft_removesIt() throws {
        // Given: アプリを消して入れ直すと、キーチェーンの鍵だけが残る
        try keys.save(Data(repeating: 1, count: 32))
        XCTAssertTrue(makeStore().hasLeftovers)

        // When
        try makeStore().eraseEverything()

        // Then
        XCTAssertNil(keys.current)
    }

    // MARK: - 置き場所の設定

    func test_createSession_always_excludesFolderFromBackup() throws {
        // When
        _ = try makeStore().createSession(.started())

        // Then
        XCTAssertEqual(try folder.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func test_sessions_backupMarkLost_putsItBack() throws {
        // Given
        _ = try makeStore().createSession(.started())
        // OS の機能で外すと、少し遅れて反映され、付け直した印まで消えることがある。そのため、印を直接消す
        XCTAssertEqual(removexattr(folder.url.path, "com.apple.metadata:com_apple_backup_excludeItem", 0), 0)

        // When
        _ = try makeStore().sessions()

        // Then
        XCTAssertEqual(
            try URL(fileURLWithPath: folder.url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup,
            true
        )
    }
}
