import Foundation

/// 端末から届いた位置
public struct LocationFix: Sendable {
    public let point: TrackPoint
    /// OS が「偽の位置」の印を付けたか
    public let isSimulated: Bool

    public init(point: TrackPoint, isSimulated: Bool) {
        self.point = point
        self.isSimulated = isSimulated
    }
}

public struct BatteryState: Equatable, Sendable {
    /// 電池の残り（%）。読めないときは nil
    public let percent: Int?
    public let isCharging: Bool

    public init(percent: Int?, isCharging: Bool) {
        self.percent = percent
        self.isCharging = isCharging
    }

    func isTooLow(for limits: RecordingLimits) -> Bool {
        guard !isCharging, let percent else { return false }
        return percent <= limits.minBatteryPercent
    }
}

public enum LocationPermission: Sendable {
    case precise
    /// 許可されているが、「正確な位置情報」がオフ
    case approximate
    case denied
    case undetermined
}

/// 位置を受け取り始める・やめる処理
@MainActor
public protocol LocationTracking: AnyObject {
    func begin()
    func end()
}

/// 端末の今の状態
@MainActor
public protocol RecordingDevice: AnyObject {
    var now: Date { get }
    /// 端末が起動してからの秒数。眠っている間も進み、端末の時計を変えても変わらないもの
    var uptime: TimeInterval { get }
    var battery: BatteryState { get }
    /// 例: `Asia/Tokyo`
    var timeZoneName: String { get }
    /// 分からないときは nil
    var freeBytes: Int64? { get }
    var locationPermission: LocationPermission { get }
    var isAppInBackground: Bool { get }
}

public protocol LoginChecking {
    /// 今だけ確かめられないときは、エラーを投げる
    func isLoggedIn() throws -> Bool
}

/// 記録が止まったことを、通知で知らせる処理
@MainActor
public protocol StopAnnouncing: AnyObject {
    /// 通知を出せたら、`Recorder.noticeWasDelivered` を呼ぶ
    func announce(_ notice: RecordingNotice)
}
