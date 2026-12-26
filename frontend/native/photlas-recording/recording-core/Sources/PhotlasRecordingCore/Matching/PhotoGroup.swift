import Foundation

/// 一覧にある写真1枚の、照合の状態
struct ListedPhoto: Comparable {
    enum Clock: Equatable {
        case offset(UTCOffset)
        /// カメラの時計が UTC から進んでいる秒数
        case timeQR(shift: TimeInterval)

        var shift: TimeInterval {
            switch self {
            case .offset(let offset): offset.seconds
            case .timeQR(let shift): shift
            }
        }
    }

    /// 選んだ順
    let order: Int
    let details: PhotoDetails
    /// 照合するように言われたか
    var isListed = false
    /// カメラの時計がどの時刻か。決まるまで nil
    var clock: Clock?
    /// 撮影場所を推定できたか
    var isMatched = false

    var usesTimeQR: Bool {
        if case .timeQR = clock { true } else { false }
    }

    var offset: UTCOffset? {
        if case .offset(let offset) = clock { offset } else { nil }
    }

    var groupKey: PhotoGroup.Key? { details.takenAt.map { .init(camera: details.camera, day: $0.day) } }

    static func < (left: ListedPhoto, right: ListedPhoto) -> Bool {
        let (leftTime, rightTime) = (left.details.takenAt?.seconds ?? 0, right.details.takenAt?.seconds ?? 0)
        return (leftTime, left.order) < (rightTime, right.order)
    }

    static func == (left: ListedPhoto, right: ListedPhoto) -> Bool { left.order == right.order }
}

/// 同じカメラ・同じ日（カメラの時計での日付）の写真の、時計の決め方
struct PhotoGroup {
    struct Key: Hashable, Comparable {
        let camera: CameraID
        let day: Int

        static func < (left: Key, right: Key) -> Bool { (left.day, left.camera.sortKey) < (right.day, right.camera.sortKey) }
    }

    /// 写真に書かれた時差のうち、そのまま使うもの
    var photoOffsets: [UTCOffset] = []
    /// いつもの時刻・質問の答え・選び直しで決めた時差
    var chosenOffset: UTCOffset?
    /// 選び直すときの選択肢
    var candidates: [UTCOffset] = []
    /// 質問に答えずに閉じた。次に写真を選ぶまで、もう聞かない
    var isDeclined = false
    private(set) var hasReselected = false
    /// 画面に出している、選び直しの選択肢
    var choice: ClockQuestion?

    var isUndecided: Bool { chosenOffset == nil && photoOffsets.isEmpty }

    /// 1つのカメラ・日の時差は1つにそろえる。ただし、写真に書かれた時差が使えるなら、写真ごとに従う
    func offset(for details: PhotoDetails) -> UTCOffset? {
        if let offset = details.offset, photoOffsets.contains(offset) { return offset }
        return chosenOffset ?? photoOffsets.last
    }

    mutating func reselect(_ offset: UTCOffset) {
        photoOffsets = []
        chosenOffset = offset
        hasReselected = true
        choice = nil
    }

    mutating func startNewPick() {
        isDeclined = false
        hasReselected = false
        choice = nil
    }
}
