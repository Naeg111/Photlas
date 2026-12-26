import Foundation

/// 端末にある記録の時間と、そのときのスマートフォンのタイムゾーン
struct PhoneTimeline {
    struct Session {
        let id: Int64
        let start: Date
        let end: Date

        func contains(_ time: Date) -> Bool { (start...end).contains(time) }
    }

    /// 1つのタイムゾーンにいた間
    struct Stay {
        let zone: TimeZone
        let sessionID: Int64
        let start: Date
        /// その地域での日付
        let days: ClosedRange<Int>
    }

    private let sessions: [Session]
    private let stays: [Stay]

    /// - Parameter now: 記録中のものは、今の時刻までを記録の時間とみなす
    init(tracks: [StoredTrack], now: Date) {
        sessions = tracks.map { Session(id: $0.id, start: $0.info.startedAt, end: max($0.info.startedAt, $0.info.endedAt ?? now)) }
        stays = zip(tracks, sessions).flatMap { track, session in
            let starts = track.info.timeZones.map(\.since)
            return zip(track.info.timeZones, starts.dropFirst() + [session.end]).map {
                Stay(zone: TimeZone(identifier: $0.name) ?? .gmt, sessionID: session.id, start: $0.since, end: $1)
            }
        }
    }

    // MARK: - 記録の時間

    func session(at time: Date) -> Session? { sessions.first { $0.contains(time) } }

    /// カメラの時計が `offset` の時刻だとみなしたとき、記録の時間に入る写真の枚数
    func count(_ times: [CameraTime], offset: UTCOffset) -> Int {
        times.filter { session(at: $0.date(shiftedBy: offset.seconds)) != nil }.count
    }

    /// QR を撮った記録。QR は記録を始めた直後に出すので、QR の時刻（30秒の始まり）が記録の始まりより前のことがある
    func session(showingQRAt qrTime: Date) -> Session? {
        sessions.first { $0.start <= qrTime + CameraRecord.ClockGap.qrDuration && qrTime <= $0.end }
    }

    // MARK: - スマートフォンの時差

    /// その時刻の、スマートフォンの時差
    func phoneOffset(at time: Date, in session: Session) -> UTCOffset {
        let zone = (stays.last { $0.sessionID == session.id && $0.start <= time } ?? stays.first { $0.sessionID == session.id })?.zone
        return zone.map { UTCOffset(of: $0, at: time) } ?? UTCOffset(minutes: 0)
    }

    /// カメラの日付の前後1日の記録から分かる、その日のスマートフォンの時差。移動日は2つ以上になる
    func phoneOffsets(around day: Int) -> [UTCOffset] {
        stays.filter { $0.days.overlaps(day - 1...day + 1) }.map { UTCOffset(of: $0.zone, onDay: day) }.uniqued()
    }

    /// 端末にあるすべての記録に出てきた、スマートフォンの時差
    var allPhoneOffsets: [UTCOffset] {
        stays.flatMap { stay in [stay.days.lowerBound, stay.days.upperBound].map { UTCOffset(of: stay.zone, onDay: $0) } }.uniqued()
    }

    /// その日にその時差だった地域。なければ、ほかの日にその時差だった地域（夏時間が切り替わったときなど）
    func place(with offset: UTCOffset, on day: Int) -> (zone: TimeZone, isDaylight: Bool)? {
        let nearest = stays.sorted { $0.distance(to: day) < $1.distance(to: day) }
        if let stay = nearest.first(where: { UTCOffset(of: $0.zone, onDay: day) == offset }) {
            return (stay.zone, stay.zone.isDaylightSavingTime(for: stay.zone.noon(ofDay: day)))
        }
        for stay in nearest {
            for day in [stay.days.lowerBound, stay.days.upperBound] where UTCOffset(of: stay.zone, onDay: day) == offset {
                return (stay.zone, stay.zone.isDaylightSavingTime(for: stay.zone.noon(ofDay: day)))
            }
        }
        return nil
    }
}

private extension PhoneTimeline.Stay {
    init(zone: TimeZone, sessionID: Int64, start: Date, end: Date) {
        let firstDay = zone.localDay(at: start)
        self.init(zone: zone, sessionID: sessionID, start: start, days: firstDay...max(firstDay, zone.localDay(at: end)))
    }

    func distance(to day: Int) -> Int { max(0, days.lowerBound - day, day - days.upperBound) }
}

private extension UTCOffset {
    init(of zone: TimeZone, at time: Date) {
        self.init(minutes: zone.secondsFromGMT(for: time) / 60)
    }

    /// 夏時間は夜中に切り替わるので、正午の時差をその日の時差とする
    init(of zone: TimeZone, onDay day: Int) {
        self.init(of: zone, at: zone.noon(ofDay: day))
    }
}

private extension TimeZone {
    func localDay(at time: Date) -> Int {
        Int(((time.timeIntervalSince1970 + TimeInterval(secondsFromGMT(for: time))) / 86_400).rounded(.down))
    }

    func noon(ofDay day: Int) -> Date {
        let noonInUTC = Date(timeIntervalSince1970: TimeInterval(day) * 86_400 + 43_200)
        let nearNoon = noonInUTC - TimeInterval(secondsFromGMT(for: noonInUTC))
        return noonInUTC - TimeInterval(secondsFromGMT(for: nearNoon))
    }
}

extension Sequence where Element: Hashable {
    /// 順番を変えずに、重なりを除く
    func uniqued() -> [Element] {
        var seen: Set<Element> = []
        return filter { seen.insert($0).inserted }
    }
}
