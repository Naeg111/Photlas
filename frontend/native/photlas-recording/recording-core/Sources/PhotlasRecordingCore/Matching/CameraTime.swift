import Foundation

/// カメラの時計が示していた日時。どの地域の時刻かは、これだけでは分からない。
///
/// 読み方は画面側（`frontend/src/utils/takenAt.ts`）と同じにする。同じデータ（`test-data/taken-at.json`）で確かめている。
public struct CameraTime: Codable, Comparable, Hashable, Sendable {
    /// デジタルカメラの EXIF ができる前（1990-01-01）。これより前の日時は、カメラの時計の狂いとみなす
    private static let earliestSeconds: Int64 = 631_152_000
    /// 未来の日時を許す秒数（2日）。どの地域の時刻か分からず、正しい写真でも先に見えることがあるため
    private static let futureMargin: TimeInterval = 2 * 24 * 60 * 60

    /// この日時を UTC の時刻とみなしたときの、1970年からの秒数
    let seconds: Int64

    init(seconds: Int64) {
        self.seconds = seconds
    }

    /// EXIF の DateTimeOriginal を読む。読めない値や、実在しない日時なら nil
    public init?(exif: String) {
        let pattern = #/^\s*([0-9]{4})[:/\-]([0-9]{2})[:/\-]([0-9]{2})[ T]([0-9]{2}):([0-9]{2}):([0-9]{2})(?![0-9])/#
        guard let match = exif.firstMatch(of: pattern)?.output else { return nil }
        let text = "\(match.1)-\(match.2)-\(match.3)T\(match.4):\(match.5):\(match.6)"
        guard let date = try? Date("\(text)Z", strategy: .iso8601) else { return nil }
        self.init(seconds: Int64(date.timeIntervalSince1970))
        // 2月30日のような実在しない日時は、別の日時に直されることがある
        if self.text != text { return nil }
    }

    /// 例: `2026-11-11T14:30:00`
    public var text: String { String(Date(timeIntervalSince1970: TimeInterval(seconds)).formatted(.iso8601).dropLast()) }

    /// 1970年1月1日から数えた日
    var day: Int { Int((Double(seconds) / 86_400).rounded(.down)) }

    public static func < (left: CameraTime, right: CameraTime) -> Bool { left.seconds < right.seconds }

    /// 撮影日時としてありえるか
    func isPlausible(now: Date) -> Bool {
        seconds >= Self.earliestSeconds && TimeInterval(seconds) <= now.timeIntervalSince1970.rounded(.down) + Self.futureMargin
    }

    /// カメラの時計が UTC から `shift` 秒進んでいるとみなした、実際の時刻
    func date(shiftedBy shift: TimeInterval) -> Date { Date(timeIntervalSince1970: TimeInterval(seconds) - shift) }
}

/// UTC との時差。世界の時差は、すべて15分の倍数
public struct UTCOffset: Codable, Hashable, Sendable {
    private static let step = 15
    /// 世界で使われている時差の範囲（-12:00〜+14:00）
    private static let range = -720...840

    public let minutes: Int

    init(minutes: Int) {
        self.minutes = minutes
    }

    /// EXIF の OffsetTimeOriginal（例: `+09:00`）を読む。使えない値なら nil
    public init?(exif: String) {
        guard let match = exif.wholeMatch(of: #/([+\-])([0-9]{2}):([0-9]{2})/#)?.output,
              let hours = Int(match.2), let rest = Int(match.3), rest < 60
        else { return nil }
        let total = (hours * 60 + rest) * (match.1 == "-" ? -1 : 1)
        guard Self.range.contains(total), total.isMultiple(of: Self.step) else { return nil }
        self.init(minutes: total)
    }

    /// 秒数を、いちばん近い15分の倍数に丸める。ありえる範囲の外なら nil
    init?(rounding seconds: TimeInterval) {
        let steps = (seconds / TimeInterval(Self.step * 60)).rounded()
        guard abs(steps) < 1_000, Self.range.contains(Int(steps) * Self.step) else { return nil }
        self.init(minutes: Int(steps) * Self.step)
    }

    var seconds: TimeInterval { TimeInterval(minutes * 60) }
}
