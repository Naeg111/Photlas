import Foundation

/// 記録中の1回分の状態
struct OngoingTrack {
    let id: Int64
    var info: SessionInfo
    private(set) var pointCount = 0
    private(set) var lastPoint: TrackPoint?
    /// 偽の位置だけが届き始めた時点（端末が起動してからの秒数）
    private var simulatedSince: TimeInterval?

    init(id: Int64, info: SessionInfo) {
        self.id = id
        self.info = info
    }

    /// 途中まで保存した記録の続き
    init(continuing track: StoredTrack, lastPoint: TrackPoint) {
        self.init(id: track.id, info: track.info)
        pointCount = track.pointCount
        self.lastPoint = lastPoint
    }

    func elapsed(at uptime: TimeInterval) -> TimeInterval { uptime - info.startedUptime }

    /// 偽の位置だけが続いている長さを数える。本物が届いたら、数え直す
    mutating func measureSimulated(_ isSimulated: Bool, at uptime: TimeInterval) -> TimeInterval {
        guard isSimulated else {
            simulatedSince = nil
            return 0
        }
        let since = simulatedSince ?? uptime
        simulatedSince = since
        return uptime - since
    }

    func shouldSave(_ point: TrackPoint, limits: RecordingLimits) -> Bool {
        // 誤差がマイナスのものは、位置が分からなかったという印
        guard point.accuracy >= 0 else { return false }
        // 始めた直後には、OS が前に取っておいた古い位置が届くことがある
        guard let lastPoint else { return point.time >= info.startedAt }
        // 端末の時計を戻されても保存が止まらないよう、時刻の差は向きを問わない
        let interval = abs(point.time.timeIntervalSince(lastPoint.time))
        return interval >= limits.saveInterval || point.distance(to: lastPoint) >= limits.saveDistance
    }

    mutating func didSave(_ point: TrackPoint) {
        lastPoint = point
        pointCount += 1
    }
}
