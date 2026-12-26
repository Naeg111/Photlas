import Foundation

/// 照合を1回進めるあいだに使う、端末の記録
struct MatchSession {
    let timeline: PhoneTimeline
    var memory: CameraMemory

    private let store: TrackStore
    /// 点は1つずつ暗号を解くので、同じ記録を何度も読まないようにする
    private var estimators: [Int64: PlaceEstimator] = [:]

    init(store: TrackStore, now: Date) throws {
        self.store = store
        timeline = PhoneTimeline(tracks: try store.sessions(), now: now)
        memory = try CameraMemory(store: store, now: now)
    }

    func rules(for key: PhotoGroup.Key) -> ClockRules {
        ClockRules(timeline: timeline, memory: memory, camera: key.camera, day: key.day)
    }

    /// 写真の時計を直せる QR のうち、最後に撮ったもの。同じ日か、同じ記録の中で撮った QR だけを使う
    func usableGap(for details: PhotoDetails) -> CameraRecord.ClockGap? {
        guard let takenAt = details.takenAt else { return nil }
        return memory.clockGaps(of: details.camera).filter { gap in
            if gap.takenAt.day == takenAt.day { return true }
            return timeline.session(showingQRAt: gap.qrTime)?.contains(takenAt.date(shiftedBy: gap.shift)) == true
        }.max { ($0.qrTime, $0.takenAt) < ($1.qrTime, $1.takenAt) }
    }

    /// - Returns: 記録の時間に入らないか、その記録に点が1つもなければ nil
    mutating func match(_ photo: ListedPhoto, id: String) throws -> MatchedPhoto? {
        guard let takenAt = photo.details.takenAt, let clock = photo.clock else { return nil }
        let time = takenAt.date(shiftedBy: clock.shift)
        guard let session = timeline.session(at: time),
              let place = try estimator(of: session).estimate(at: time, isClockCorrected: photo.usesTimeQR)
        else { return nil }

        let phoneOffset = timeline.phoneOffset(at: time, in: session)
        return MatchedPhoto(
            photoID: id, latitude: place.latitude.roundedToSixDecimals, longitude: place.longitude.roundedToSixDecimals,
            confidence: place.confidence, takenAt: CameraTime(seconds: takenAt.seconds + Int64(phoneOffset.seconds - clock.shift)),
            offset: phoneOffset, isOffsetFromPhoto: photo.offset != nil && photo.offset == photo.details.offset
        )
    }

    func options(_ offsets: [UTCOffset], for times: [CameraTime], selected: UTCOffset?) -> [ClockOption] {
        let day = times.first?.day ?? 0
        let choices = offsets.map { (offset: $0, place: timeline.place(with: $0, on: day), count: timeline.count(times, offset: $0)) }
        let names = choices.compactMap(\.place?.zone.identifier)
        return choices.enumerated().sorted { ($1.element.count, $0.offset) < ($0.element.count, $1.offset) }.map { _, choice in
            let isSeasonNeeded = names.filter { $0 == choice.place?.zone.identifier }.count > 1
            return ClockOption(
                id: UUID().uuidString, offset: choice.offset, timeZoneName: choice.place?.zone.identifier,
                season: isSeasonNeeded ? choice.place.map { $0.isDaylight ? .summer : .winter } : nil,
                photoCount: choice.count, isSelected: choice.offset == selected
            )
        }
    }

    private mutating func estimator(of session: PhoneTimeline.Session) throws -> PlaceEstimator {
        if let estimator = estimators[session.id] { return estimator }
        let estimator = PlaceEstimator(points: try store.points(of: session.id))
        estimators[session.id] = estimator
        return estimator
    }
}

private extension Double {
    /// 約10cm の細かさにする。地図でピンを置いたときと同じ
    var roundedToSixDecimals: Double { (self * 1_000_000).rounded() / 1_000_000 }
}
