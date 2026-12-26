import Foundation

/// 保存する位置1つ分（記録点）
public struct TrackPoint: Codable, Equatable, Sendable {
    /// 位置を受け取った時刻ではなく、位置の情報に付いている時刻。ミリ秒まで
    public let time: Date
    public let latitude: Double
    public let longitude: Double
    /// 誤差（m）
    public let accuracy: Double

    public init(time: Date, latitude: Double, longitude: Double, accuracy: Double) {
        self.time = time.roundedToMilliseconds
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
    }

    /// ほかの点までの距離（m）。地球を球とみなして計算する
    func distance(to other: TrackPoint) -> Double {
        let earthRadius = 6_371_000.0
        let latitudes = (latitude * .pi / 180, other.latitude * .pi / 180)
        let halfLatitude = sin((latitudes.1 - latitudes.0) / 2)
        let halfLongitude = sin((other.longitude - longitude) * .pi / 360)
        let chord = halfLatitude * halfLatitude + cos(latitudes.0) * cos(latitudes.1) * halfLongitude * halfLongitude
        return 2 * earthRadius * asin(min(1, chord.squareRoot()))
    }
}

extension Date {
    var roundedToMilliseconds: Date {
        Date(timeIntervalSince1970: (timeIntervalSince1970 * 1_000).rounded() / 1_000)
    }
}
