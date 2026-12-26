import XCTest
@testable import PhotlasRecordingCore

/// Spec#165（3.2・3.3）: カメラの時計がどの時刻かの決め方。Android と同じデータで確かめる
final class CameraClockCaseTests: XCTestCase {
    private let folder = TemporaryFolder()

    override func tearDown() {
        folder.remove()
    }

    func test_match_sharedCases_matchesExpected() async throws {
        for item in try SharedTestData.load([ClockCase].self, from: "camera-clock-cases") {
            folder.remove()
            // Given
            let store = TrackStore(folder: folder.url, parentKey: FakeParentKeyStore())
            try item.prepare(store)
            let matcher = PhotoMatcher(store: store, now: { item.now })
            for qr in item.timeQrs { _ = try await matcher.learn(qr.reading) }
            let ids = await matcher.add(item.photos.map(\.details))

            // When
            var step = try await matcher.match(ids)
            for expected in item.questions {
                guard case .question(let question) = step else { return XCTFail("質問が出ない: \(item.name)") }
                XCTAssertEqual(question.options.map(ClockCase.Option.init), expected.options, item.name)
                let answer = question.options.first { $0.offset.minutes == expected.answer }
                step = try await matcher.answer(question.id, with: answer?.id)
            }

            // Then
            guard case .done(let result) = step else { return XCTFail("余計な質問が出た: \(item.name)") }
            let matched = Dictionary(uniqueKeysWithValues: result.matched.map { ($0.photoID, ClockCase.Expected($0, in: result)) })
            for (id, photo) in zip(ids, item.photos) {
                let expected = item.expected[photo.id] ?? nil
                XCTAssertEqual(matched[id], expected, "\(item.name) \(photo.id)")
                XCTAssertEqual(result.unmatchedIDs.contains(id), expected == nil, "\(item.name) \(photo.id)")
            }
            XCTAssertEqual(try ClockCase.confirmedRecords(in: store), item.savedRecords, item.name)
        }
    }
}

private struct ClockCase: Decodable {
    struct Session: Decodable {
        struct Zone: Decodable { let since: Date, name: String }
        let start: Date, end: Date?, timeZones: [Zone]
    }
    struct Record: Decodable, Equatable { let camera: String, phoneOffset: Int, cameraOffset: Int }
    struct TimeQr: Decodable { let camera: String, takenAt: String, qrTime: Date }
    struct Photo: Decodable { let id: String, camera: String, takenAt: String, offset: String? }
    struct Option: Decodable, Equatable { let offset: Int, count: Int, timeZone: String?, season: String? }
    struct Question: Decodable { let options: [Option], answer: Int? }
    /// source: photo は写真の時差の記録、timeQr は QR、decided はそのほか
    struct Expected: Decodable, Equatable { let takenAt: String, offset: Int, source: String }

    let name: String, now: Date
    let sessions: [Session], records: [Record], timeQrs: [TimeQr], photos: [Photo], questions: [Question]
    let expected: [String: Expected?], savedRecords: [Record]

    /// 記録の時間に入ったかだけを見るので、記録点は始めの1つだけにする
    func prepare(_ store: TrackStore) throws {
        for session in sessions {
            var info = SessionInfo(startedAt: session.start, startedUptime: 0, timeZoneName: session.timeZones[0].name)
            for zone in session.timeZones.dropFirst() { info = info.movedToTimeZone(zone.name, at: zone.since) }
            if let end = session.end { info = info.ended(at: end, reason: .manual) }
            let id = try store.createSession(info)
            try store.append(TrackPoint(time: session.start, latitude: 35, longitude: 139, accuracy: 5), to: id)
        }
        for record in records {
            try store.save(.confirmed(.init(
                camera: .test(record.camera), phoneOffset: .init(minutes: record.phoneOffset),
                cameraOffset: .init(minutes: record.cameraOffset), usedAt: now
            )), replacing: [])
        }
    }

    static func confirmedRecords(in store: TrackStore) throws -> [Record] {
        try store.cameraRecords().compactMap {
            guard case .confirmed(let confirmed) = $0.record else { return nil }
            return Record(
                camera: confirmed.camera.model, phoneOffset: confirmed.phoneOffset.minutes, cameraOffset: confirmed.cameraOffset.minutes
            )
        }
    }
}

private extension ClockCase.TimeQr {
    var reading: TimeQRReading {
        get throws { TimeQRReading(camera: .test(camera), takenAt: try XCTUnwrap(CameraTime(exif: takenAt)), qrTime: qrTime) }
    }
}

private extension ClockCase.Photo {
    var details: PhotoDetails {
        PhotoDetails(camera: .test(camera), takenAt: CameraTime(exif: takenAt), offset: offset.flatMap(UTCOffset.init(exif:)))
    }
}

private extension ClockCase.Option {
    init(_ option: ClockOption) {
        self.init(
            offset: option.offset.minutes, count: option.photoCount, timeZone: option.timeZoneName, season: option.season?.rawValue
        )
    }
}

private extension ClockCase.Expected {
    init(_ photo: MatchedPhoto, in result: MatchResult) {
        let source = photo.isOffsetFromPhoto ? "photo" : result.usesTimeQR ? "timeQr" : "decided"
        self.init(takenAt: photo.takenAt.text, offset: photo.offset.minutes, source: source)
    }
}
