import Foundation
@testable import PhotlasRecordingCore

enum FakeError: Error {
    case unavailable
}

/// キーチェーンの代わり
final class FakeParentKeyStore: ParentKeyStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var key: Data?
    private var isBroken = false

    var current: Data? { lock.withLock { key } }

    func breakDown() { lock.withLock { isBroken = true } }
    func repair() { lock.withLock { isBroken = false } }
    func lose() { lock.withLock { key = nil } }

    func load() throws -> Data? { try perform { key } }
    func save(_ key: Data) throws { try perform { self.key = key } }
    func clear() throws { try perform { key = nil } }

    private func perform<Value>(_ work: () -> Value) throws -> Value {
        try lock.withLock {
            if isBroken { throw FakeError.unavailable }
            return work()
        }
    }
}

/// テストごとに使い捨てのフォルダ
struct TemporaryFolder {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("photlas-\(UUID().uuidString)")

    var fileNames: [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: url.path).sorted()) ?? []
    }

    /// フォルダの中の全ファイルの中身をつなげたもの。平文が残っていないかを調べるのに使う
    var allBytes: Data {
        fileNames.reduce(into: Data()) { $0.append((try? Data(contentsOf: url.appendingPathComponent($1))) ?? Data()) }
    }

    func remove() { try? FileManager.default.removeItem(at: url) }
}

extension Date {
    /// 2026-12-26 09:00:00 UTC から数えた時刻
    static func at(_ seconds: TimeInterval) -> Date { Date(timeIntervalSince1970: 1_798_275_600 + seconds) }
}

extension TrackPoint {
    static func at(_ seconds: TimeInterval, latitude: Double = 35.681236, longitude: Double = 139.767125) -> TrackPoint {
        TrackPoint(time: .at(seconds), latitude: latitude, longitude: longitude, accuracy: 5)
    }
}

extension SessionInfo {
    static func started(at seconds: TimeInterval = 0) -> SessionInfo {
        SessionInfo(startedAt: .at(seconds), startedUptime: 1_000 + seconds, timeZoneName: "Asia/Tokyo")
    }
}

extension CameraID {
    static func test(_ model: String) -> CameraID { CameraID(make: model.isEmpty ? nil : "Maker", model: model, serialNumber: nil) }
}

extension UTCOffset {
    static func hours(_ hours: Int) -> UTCOffset { UTCOffset(minutes: hours * 60) }
}

@MainActor
final class FakeTracking: LocationTracking {
    private(set) var isRunning = false
    private(set) var beginCount = 0

    func begin() {
        isRunning = true
        beginCount += 1
    }

    func end() { isRunning = false }
}

/// 端末の時計・電池・許可の代わり
@MainActor
final class FakeDevice: RecordingDevice {
    var now = Date.at(0)
    var uptime: TimeInterval = 1_000
    var battery = BatteryState(percent: 80, isCharging: false)
    var timeZoneName = "Asia/Tokyo"
    var freeBytes: Int64? = 1_000_000_000
    var locationPermission = LocationPermission.precise
    var isAppInBackground = false

    /// 端末の時計と、起動してからの秒数を、同じだけ進める
    func advance(_ seconds: TimeInterval) {
        now += seconds
        uptime += seconds
    }
}

final class FakeLogin: LoginChecking, @unchecked Sendable {
    var state: Result<Bool, FakeError> = .success(true)
    func isLoggedIn() throws -> Bool { try state.get() }
}

@MainActor
final class FakeAnnouncer: StopAnnouncing {
    private(set) var announced: [RecordingNotice] = []
    func announce(_ notice: RecordingNotice) { announced.append(notice) }
}
