import Foundation

/// 時刻合わせ QR（Spec#165 の 3.2）の中身。カメラで撮っておくと、あとでカメラの時計のずれが分かる
public struct TimeQRCode: Equatable, Sendable {
    /// 中身を替える間隔（秒）。毎分0秒と30秒に替える
    private static let interval: TimeInterval = 30

    /// QR に入れる文字。読み取る側（Spec#165）と合わせる
    public let content: String
    /// 次に替えるまでの秒数
    public let remaining: TimeInterval

    public init(at time: Date) {
        let seconds = time.timeIntervalSince1970
        let start = (seconds / Self.interval).rounded(.down) * Self.interval
        content = "photlas-time:1:\(Int64(start))"
        remaining = start + Self.interval - seconds
    }
}
