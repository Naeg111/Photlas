import Foundation

/// QR も時差の記録も使えない写真の、カメラの時計の決め方（Spec#165 の 3.3.3 の3・4）
struct ClockRules {
    enum Verdict: Equatable {
        case use(UTCOffset)
        /// 記録に入る写真が多い順
        case ask([UTCOffset])
        /// どの時刻とみなしても、記録に入る写真がない
        case leaveOut
    }

    private let timeline: PhoneTimeline
    private let day: Int
    private let phoneOffsets: [UTCOffset]
    private let usual: UTCOffset?
    private let last: UTCOffset?

    init(timeline: PhoneTimeline, memory: CameraMemory, camera: CameraID, day: Int) {
        self.timeline = timeline
        self.day = day
        phoneOffsets = timeline.phoneOffsets(around: day)
        usual = phoneOffsets.count == 1 ? memory.usualOffset(of: camera, phoneOffset: phoneOffsets[0]) : nil
        last = memory.lastOffset(of: camera)
    }

    /// 撮影した日の、スマートフォンの時差。移動日は1つに決まらないので nil
    var phoneOffset: UTCOffset? { phoneOffsets.count == 1 ? phoneOffsets[0] : nil }

    func judge(_ times: [CameraTime]) -> Verdict {
        // 前後1日に記録がなければ、どの時刻とみなしても入らない
        guard !phoneOffsets.isEmpty else { return .leaveOut }
        let options = sortedByCount(candidates, times)
        guard let most = options.first, timeline.count(times, offset: most) > 0 else { return .leaveOut }
        guard let expected else { return .ask(options) }

        let expectedCount = timeline.count(times, offset: expected)
        let better = options.filter { timeline.count(times, offset: $0) > expectedCount }
        // カメラの時計はふだん変えないので、同じ枚数なら、いつもの時刻を優先する
        return better.isEmpty ? .use(expected) : .ask(better + [expected])
    }

    /// 選択肢になりうる時差。カメラの時計を選び直すときにも使う
    var candidates: [UTCOffset] {
        let known = [usual, last].compactMap { $0 }
        return (known + phoneOffsets + (isNewCameraOnTrip ? timeline.allPhoneOffsets : [])).uniqued()
    }

    /// 聞かなくてもよい時差。初めての状況なら nil
    private var expected: UTCOffset? {
        guard let phoneOffset else { return nil }
        if let usual { return usual }
        if let last { return last == phoneOffset ? phoneOffset : nil }
        return isNewCameraOnTrip ? nil : phoneOffset
    }

    /// 新しいカメラは比べる相手がないので、最近ほかの時差の場所にいたなら確認する
    private var isNewCameraOnTrip: Bool { last == nil && timeline.allPhoneOffsets.count > 1 }

    /// 同じ枚数なら、もとの順のままにする
    private func sortedByCount(_ offsets: [UTCOffset], _ times: [CameraTime]) -> [UTCOffset] {
        offsets.enumerated()
            .map { (index: $0.offset, offset: $0.element, count: timeline.count(times, offset: $0.element)) }
            .sorted { ($1.count, $0.index) < ($0.count, $1.index) }
            .map(\.offset)
    }
}
