import Foundation

public enum Season: String, Sendable {
    case summer
    case winter
}

/// カメラの時計の選択肢
public struct ClockOption: Equatable, Sendable {
    /// 答えるときに使う番号。毎回変わる
    public let id: String
    public let offset: UTCOffset
    /// 例: `Asia/Taipei`。その時差だった地域の記録がなければ nil
    public let timeZoneName: String?
    /// 同じ地域の夏時間と冬時間が並ぶときだけ入れる
    public let season: Season?
    /// この時刻とみなすと、記録の時間に入る写真の枚数
    public let photoCount: Int
    /// 今使っているもの（選び直すときだけ true になる）
    public let isSelected: Bool
}

extension ClockOption {
    /// 例:「日本時間」。地域が分からなければ nil
    public func placeName(language: String) -> String? {
        guard let timeZoneName, let zone = TimeZone(identifier: timeZoneName), !timeZoneName.hasPrefix("Etc/"), timeZoneName != "GMT"
        else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: language)
        formatter.timeZone = zone
        // 国や都市の名前を使う形。ほかの形だと「中央ヨーロッパ時間」のように、どこの時刻か分かりにくい
        formatter.dateFormat = "VVVV"
        return formatter.string(from: Date())
    }
}

/// 「このカメラの時計は、どの時刻に合わせていましたか？」
public struct ClockQuestion: Equatable, Sendable {
    public let id: String
    public let photoIDs: [String]
    public let options: [ClockOption]
}

/// 撮影場所を推定できた写真
public struct MatchedPhoto: Equatable, Sendable {
    public let photoID: String
    public let latitude: Double
    public let longitude: Double
    public let confidence: PlaceConfidence
    /// 撮影した場所の現地の日時
    public let takenAt: CameraTime
    /// 撮影した場所の時差
    public let offset: UTCOffset
    /// 実際の時刻を、写真に書かれた時差の記録から決めたか
    public let isOffsetFromPhoto: Bool
}

public struct MatchResult: Equatable, Sendable {
    public let matched: [MatchedPhoto]
    /// 撮影場所を推定できなかった写真
    public let unmatchedIDs: [String]
    /// カメラの時計を選び直せるもの
    public let clockChoices: [ClockQuestion]
    public let usesTimeQR: Bool
}

public enum MatchStep: Equatable, Sendable {
    /// 答えを受け取るまで、先に進めない
    case question(ClockQuestion)
    case done(MatchResult)
}

public enum PhotoMatcherError: Error, Equatable {
    /// こちらで出した番号ではない
    case unknownID
}
