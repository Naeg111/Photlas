import Foundation

/// 記録が終わった理由。名前は保存した中身と画面側の両方で使うので、変えない
public enum EndReason: String, Codable, Sendable {
    /// 自分で止めた
    case manual
    case timeLimit
    case battery
    /// アプリや端末が終了して、途切れた
    case interrupted
    case cannotSave
    case locationSettingsChanged
    /// 位置を偽るアプリなどの、偽の位置しか届かなかった
    case simulatedLocation
}

/// 1回の記録（撮影セッション）の情報
public struct SessionInfo: Codable, Equatable, Sendable {
    /// その時刻から使っていたタイムゾーン
    public struct ZoneChange: Codable, Equatable, Sendable {
        public let since: Date
        /// 例: `Asia/Taipei`
        public let name: String
    }

    public let startedAt: Date
    /// 記録を始めたときの、端末が起動してからの秒数。端末の時計を変えられても、経過時間を正しく数えるのに使う
    public let startedUptime: TimeInterval
    /// 途中でタイムゾーンが変わるたびに増える。最初の1件は、始めたときのもの
    public private(set) var timeZones: [ZoneChange]
    public private(set) var endedAt: Date?
    public private(set) var endReason: EndReason?

    public init(startedAt: Date, startedUptime: TimeInterval, timeZoneName: String) {
        self.startedAt = startedAt.roundedToMilliseconds
        self.startedUptime = startedUptime
        timeZones = [ZoneChange(since: self.startedAt, name: timeZoneName)]
    }

    func ended(at time: Date, reason: EndReason) -> SessionInfo {
        var info = self
        // 途中で端末の時計を戻されても、終わりが始まりより前にならないようにする
        info.endedAt = max(startedAt, time.roundedToMilliseconds)
        info.endReason = reason
        return info
    }

    func movedToTimeZone(_ name: String, at time: Date) -> SessionInfo {
        var info = self
        info.timeZones.append(ZoneChange(since: time.roundedToMilliseconds, name: name))
        return info
    }
}

/// 端末に保存されている記録1回分。位置は含まない
public struct StoredTrack: Equatable, Sendable {
    public let id: Int64
    public let info: SessionInfo
    public let pointCount: Int
}
