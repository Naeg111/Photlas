import Foundation

/// 時刻合わせ QR（Spec#165 の 3.2）の中身。カメラで撮っておくと、あとでカメラの時計のずれが分かる
public struct TimeQRCode: Equatable, Sendable {
    /// 中身を替える間隔（秒）。毎分0秒と30秒に替える
    private static let interval = CameraRecord.ClockGap.qrDuration
    /// アプリ専用の形式の印と、形の番号
    private static let prefix = "photlas-time:1:"

    /// QR に入れる文字
    public let content: String
    /// 次に替えるまでの秒数
    public let remaining: TimeInterval

    public init(at time: Date) {
        let seconds = time.timeIntervalSince1970
        let start = (seconds / Self.interval).rounded(.down) * Self.interval
        content = "\(Self.prefix)\(Int64(start))"
        remaining = start + Self.interval - seconds
    }

    /// 読み取った QR の中身から、QR を出し始めた時刻を読む。Photlas の QR でなければ nil
    static func time(from content: String) -> Date? {
        guard content.hasPrefix(prefix) else { return nil }
        let digits = content.dropFirst(prefix.count)
        // Int の読み方は「+1」や全角の数字も受け付けるので、先に確かめる
        guard (1...12).contains(digits.count), digits.allSatisfy({ ("0"..."9").contains($0) }), let seconds = Int64(digits) else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(seconds))
    }
}
