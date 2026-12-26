import Foundation

/// 推定した撮影場所が、どのくらい当たっていそうか。名前は画面側でも使うので、変えない
public enum PlaceConfidence: String, Codable, Sendable {
    case high
    case medium
    case low
}

struct EstimatedPlace: Equatable {
    let latitude: Double
    let longitude: Double
    let confidence: PlaceConfidence
}

/// 記録1回分の点から、写真を撮った場所を計算する（Spec#165 の 3.4・3.5）
struct PlaceEstimator {
    /// 数値は仮の値。実機で試して見直す
    private enum Limits {
        /// 記録点とほぼ同じ時刻とみなす差（秒）
        static let sameTime: TimeInterval = 5
        static let shortGap: TimeInterval = 60
        static let longGap: TimeInterval = 5 * 60
        /// 間が長くても、ほとんど動いていないとみなす距離（m）
        static let shortDistance = 30.0
        /// 徒歩から自転車までの速さ（時速 km）
        static let slowSpeed = 20.0
        /// 立ち止まっていたとみなす速さ（時速 km）
        static let standingSpeed = 2.0
        static let goodAccuracy = 30.0
        static let fairAccuracy = 100.0
    }

    private let points: [TrackPoint]

    init(points: [TrackPoint]) {
        self.points = points.sorted { $0.time < $1.time }
    }

    /// - Parameter isClockCorrected: 写真の時刻を、時刻合わせ QR で直したか
    /// - Returns: 点が1つもなければ nil
    func estimate(at time: Date, isClockCorrected: Bool) -> EstimatedPlace? {
        let nextIndex = firstIndex(after: time)
        let previous = nextIndex > 0 ? points[nextIndex - 1] : nil
        let next = nextIndex < points.count ? points[nextIndex] : nil
        guard let previous, let next else {
            return (previous ?? next).map { EstimatedPlace($0, confidence: Self.confidence(atOnly: $0, from: time)) }
        }

        let confidence = Move(from: previous, to: next).confidence(isClockCorrected: isClockCorrected)
        let (sincePrevious, untilNext) = (time.timeIntervalSince(previous.time), next.time.timeIntervalSince(time))
        if min(sincePrevious, untilNext) <= Limits.sameTime {
            return EstimatedPlace(sincePrevious <= untilNext ? previous : next, confidence: confidence)
        }
        let ratio = sincePrevious / (sincePrevious + untilNext)
        return EstimatedPlace(
            latitude: previous.latitude + (next.latitude - previous.latitude) * ratio,
            longitude: Self.wrap(previous.longitude + Self.wrap(next.longitude - previous.longitude) * ratio),
            confidence: confidence
        )
    }

    /// 記録が何万点になることもあるので、半分ずつに絞って探す
    private func firstIndex(after time: Date) -> Int {
        var (low, high) = (0, points.count)
        while low < high {
            let middle = (low + high) / 2
            if points[middle].time > time { high = middle } else { low = middle + 1 }
        }
        return low
    }

    /// 前後の片方にしか点がないときは、速さが分からないので「高」にしない
    private static func confidence(atOnly point: TrackPoint, from time: Date) -> PlaceConfidence {
        let gap = abs(time.timeIntervalSince(point.time))
        return gap <= Limits.longGap && point.accuracy <= Limits.fairAccuracy ? .medium : .low
    }

    /// 経度を -180〜180 度に収める。180度の線をまたぐときに、地球を反対に回らないようにする
    private static func wrap(_ longitude: Double) -> Double {
        longitude > 180 ? longitude - 360 : longitude < -180 ? longitude + 360 : longitude
    }

    /// 写真の直前と直後の点の間の動き
    private struct Move {
        let gap: TimeInterval
        let distance: Double
        let accuracy: Double

        init(from previous: TrackPoint, to next: TrackPoint) {
            gap = next.time.timeIntervalSince(previous.time)
            distance = previous.distance(to: next)
            accuracy = max(previous.accuracy, next.accuracy)
        }

        /// 時速（km）
        var speed: Double { distance / gap * 3.6 }

        func confidence(isClockCorrected: Bool) -> PlaceConfidence {
            guard speed <= Limits.slowSpeed else { return .low }
            let isClose = gap <= Limits.shortGap || distance <= Limits.shortDistance
            // カメラの時計は数分狂うことがあるので、QR で直していなければ、立ち止まって撮った写真だけにする
            let isTimeReliable = isClockCorrected || speed <= Limits.standingSpeed
            if isClose && isTimeReliable && accuracy <= Limits.goodAccuracy { return .high }
            return gap <= Limits.longGap && accuracy <= Limits.fairAccuracy ? .medium : .low
        }
    }
}

private extension EstimatedPlace {
    init(_ point: TrackPoint, confidence: PlaceConfidence) {
        self.init(latitude: point.latitude, longitude: point.longitude, confidence: confidence)
    }
}
