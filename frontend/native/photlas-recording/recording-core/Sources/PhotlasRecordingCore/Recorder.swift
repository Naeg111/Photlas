import Foundation

/// 記録を始められない理由。名前は画面側でも使うので、変えない
public enum RecordingRefusal: String, Sendable {
    case alreadyRecording
    case notLoggedIn
    /// 説明画面をまだ出していない
    case notExplained
    case locationDenied
    case preciseLocationOff
    case batteryLow
    case storageLow
    case cannotSave
}

public struct RecordingStatus: Equatable, Sendable {
    public let isRecording: Bool
    public let elapsed: TimeInterval
    public let pointCount: Int
}

/// 画面の一覧に出す内容。位置は入れない
public struct TrackSummary: Codable, Equatable, Sendable {
    public let id: Int64
    public let startedAt: Date
    /// 記録を始めたときのタイムゾーン
    public let timeZoneName: String
    public let duration: TimeInterval
    public let pointCount: Int
    /// 記録中なら nil
    public let endReason: EndReason?
}

/// 位置の記録の開始・停止と、途切れた記録・古い記録の後始末を受け持つ
@MainActor
public final class Recorder {
    /// 起こし直されてから、この秒数のうちに画面が開いたら、利用者が自分で開いたとみなす
    private static let userLaunchGrace: TimeInterval = 2

    public struct Dependencies {
        let store: TrackStore
        let notices: NoticeBoard
        let tracking: any LocationTracking
        let device: any RecordingDevice
        let login: any LoginChecking
        let announcer: any StopAnnouncing

        public init(
            store: TrackStore, notices: NoticeBoard, tracking: any LocationTracking,
            device: any RecordingDevice, login: any LoginChecking, announcer: any StopAnnouncing
        ) {
            self.store = store
            self.notices = notices
            self.tracking = tracking
            self.device = device
            self.login = login
            self.announcer = announcer
        }
    }

    /// 記録の状態か、知らせが変わったときに呼ぶ
    public var onChange: (() -> Void)?

    private let limits: RecordingLimits
    private let dependencies: Dependencies
    private var ongoing: OngoingTrack?
    /// OS に起こし直されたとみて、記録の続きを仮に始めた時点。本当に起こし直されたのかが分かったら nil にする
    private var wokenAt: TimeInterval?
    /// 空き容量がないなどで保存できなかった、終わりの情報
    private var unsavedEnding: (id: Int64, info: SessionInfo)?

    private var store: TrackStore { dependencies.store }
    private var device: any RecordingDevice { dependencies.device }

    public init(limits: RecordingLimits, dependencies: Dependencies) {
        self.limits = limits
        self.dependencies = dependencies
    }

    // MARK: - 状態

    public var status: RecordingStatus {
        guard let ongoing, wokenAt == nil else { return RecordingStatus(isRecording: false, elapsed: 0, pointCount: 0) }
        return RecordingStatus(
            isRecording: true, elapsed: ongoing.elapsed(at: device.uptime), pointCount: ongoing.pointCount
        )
    }

    public func summaries() throws -> [TrackSummary] {
        try store.sessions().map { track in
            let elapsed = track.id == ongoing?.id ? ongoing?.elapsed(at: device.uptime) : nil
            return TrackSummary(
                id: track.id, startedAt: track.info.startedAt, timeZoneName: track.info.timeZones[0].name,
                duration: elapsed ?? track.info.duration, pointCount: track.pointCount, endReason: track.info.endReason
            )
        }
    }

    /// 説明画面を出したか
    public var isExplained: Bool { store.isExplained }

    public func markExplained() throws { try store.markExplained() }

    public func takeNotices() -> [RecordingNotice] { dependencies.notices.takeAll() }

    /// 通知で知らせたことは、アプリを開いたときにもう一度知らせない
    public func noticeWasDelivered(_ notice: RecordingNotice) { dependencies.notices.remove(notice) }

    // MARK: - 開始と停止

    /// 今は記録を始められない理由。始められるなら nil
    public func findRefusal() -> RecordingRefusal? {
        guard ongoing == nil else { return .alreadyRecording }
        guard let isLoggedIn = try? dependencies.login.isLoggedIn() else { return .cannotSave }
        guard isLoggedIn else { return .notLoggedIn }
        guard store.isExplained else { return .notExplained }
        switch device.locationPermission {
        case .precise: break
        case .approximate: return .preciseLocationOff
        case .denied, .undetermined: return .locationDenied
        }
        if device.battery.isTooLow(for: limits) { return .batteryLow }
        if let freeBytes = device.freeBytes, freeBytes < limits.requiredFreeBytes { return .storageLow }
        return nil
    }

    /// 記録を始める。始められなければ、理由を返す
    public func start() -> RecordingRefusal? {
        if let refusal = findRefusal() { return refusal }
        tidyRecords()
        let info = SessionInfo(
            startedAt: device.now, startedUptime: device.uptime, timeZoneName: device.timeZoneName
        )
        guard let id = try? store.createSession(info) else { return .cannotSave }
        ongoing = OngoingTrack(id: id, info: info)
        dependencies.tracking.begin()
        onChange?()
        return nil
    }

    /// 利用者が自分で止める
    public func stop() {
        finish(.manual)
    }

    // MARK: - 端末からの知らせ

    public func receive(_ fix: LocationFix) {
        guard isConfirmedRecording(), !endIfLimitReached(), !endIfOnlySimulated(fix) else { return }
        guard limits.acceptsSimulatedLocations || !fix.isSimulated else { return }
        do {
            try followTimeZone()
            try save(fix.point)
        } catch TrackStoreError.sessionNotFound {
            // ログインの側が記録を消した。続けて loginDidEnd が呼ばれるので、後始末はそこで行う
        } catch {
            finish(.cannotSave)
        }
    }

    public func batteryDidChange() {
        _ = endIfLimitReached()
    }

    public func permissionDidChange() {
        if ongoing != nil, device.locationPermission != .precise { finish(.locationSettingsChanged) }
    }

    // MARK: - アプリの起動

    /// アプリの処理が始まったときに、すぐ呼ぶ。
    ///
    /// OS に終了させられて起こし直されたのなら、すぐに位置を受け取り始めないと、裏で記録する許可が切れる。
    /// 利用者が自分で開いたのかはまだ分からないので、仮に始めておく。
    public func appDidLaunch() {
        guard ongoing == nil, (try? dependencies.login.isLoggedIn()) == true, let track = findContinuableTrack() else { return }
        ongoing = track
        wokenAt = device.uptime
        dependencies.tracking.begin()
    }

    /// アプリの画面が開いたとき（起動したときと、裏から戻ったとき）に呼ぶ
    public func appDidOpen() {
        // 位置が届く前に画面が開いたので、利用者が自分で開いた。記録は途切れている
        if wokenAt != nil { discardOngoing() }
        guard let isLoggedIn = try? dependencies.login.isLoggedIn() else { return }
        if isLoggedIn {
            tidyRecords()
            _ = endIfLimitReached()
        } else if store.hasLeftovers {
            loginDidEnd(isExpired: true)
        }
        onChange?()
    }

    // MARK: - 削除

    /// 記録を1つ消す。記録中のものは消さずに false を返す
    public func delete(_ id: Int64) throws -> Bool {
        guard id != ongoing?.id else { return false }
        try store.delete(id)
        return true
    }

    /// すべての記録を消す。記録中なら、止めてから消す
    public func deleteAll() throws {
        discardOngoing()
        unsavedEnding = nil
        defer { onChange?() }
        try store.eraseRecords()
    }

    /// ログインが終わったので、記録と説明画面の印を消す。
    ///
    /// - Parameter isExpired: 自分でログアウトしたのではなく、ログインが切れたか
    public func loginDidEnd(isExpired: Bool) {
        let wasRecording = status.isRecording
        discardOngoing()
        unsavedEnding = nil
        // 消せなくても、次にアプリを開いたときに消し直す
        try? store.eraseEverything()
        if wasRecording && isExpired { tell(.loginExpired) }
        onChange?()
    }
}

private extension Recorder {
    // MARK: 記録中

    /// 記録中か。仮に始めていたら、OS に起こし直されたのかをここで見分ける
    func isConfirmedRecording() -> Bool {
        guard ongoing != nil else { return false }
        guard let wokenAt else { return true }
        // 裏にいるまま位置が届いた。画面を開いた直後は、まだ裏にいるように見えることがあるので、少し待つ
        guard device.isAppInBackground, device.uptime - wokenAt >= Self.userLaunchGrace else { return false }
        self.wokenAt = nil
        onChange?()
        return true
    }

    func endIfLimitReached() -> Bool {
        guard let ongoing, wokenAt == nil else { return false }
        if ongoing.elapsed(at: device.uptime) >= limits.maxDuration {
            finish(.timeLimit, at: ongoing.info.startedAt + limits.maxDuration)
        } else if device.battery.isTooLow(for: limits) {
            finish(.battery)
        }
        return self.ongoing == nil
    }

    func endIfOnlySimulated(_ fix: LocationFix) -> Bool {
        guard !limits.acceptsSimulatedLocations,
              let duration = ongoing?.measureSimulated(fix.isSimulated, at: device.uptime),
              duration >= limits.simulatedLocationGrace
        else { return false }
        finish(.simulatedLocation)
        return true
    }

    func followTimeZone() throws {
        guard let track = ongoing, track.info.timeZones.last?.name != device.timeZoneName else { return }
        let info = track.info.movedToTimeZone(device.timeZoneName, at: device.now)
        try store.update(info, of: track.id)
        ongoing?.info = info
    }

    func save(_ point: TrackPoint) throws {
        guard let track = ongoing, track.shouldSave(point, limits: limits) else { return }
        try store.append(point, to: track.id)
        ongoing?.didSave(point)
    }

    // MARK: 終わり

    func finish(_ reason: EndReason, at time: Date? = nil) {
        guard let finished = ongoing else { return }
        discardOngoing()
        unsavedEnding = (finished.id, finished.info.ended(at: time ?? device.now, reason: reason))
        saveUnsavedEnding()
        if let notice = RecordingNotice(reason) { tell(notice) }
        onChange?()
    }

    func discardOngoing() {
        guard ongoing != nil else { return }
        ongoing = nil
        wokenAt = nil
        dependencies.tracking.end()
    }

    /// 保存できなければ取っておき、次にアプリを開いたときにもう一度試す
    func saveUnsavedEnding() {
        guard let ending = unsavedEnding else { return }
        do {
            try store.update(ending.info, of: ending.id)
            unsavedEnding = nil
        } catch TrackStoreError.sessionNotFound {
            unsavedEnding = nil
        } catch {}
    }

    func tell(_ notice: RecordingNotice) {
        dependencies.notices.add(notice)
        dependencies.announcer.announce(notice)
    }

    // MARK: 後始末

    /// OS に終了させられた記録のうち、続けてよいもの
    func findContinuableTrack() -> OngoingTrack? {
        guard device.locationPermission == .precise,
              let track = try? store.sessions().last, track.info.endedAt == nil,
              let lastPoint = try? store.lastPoint(of: track.id)
        else { return nil }
        let ongoing = OngoingTrack(continuing: track, lastPoint: lastPoint)
        // 端末が再起動すると、起動してからの秒数が巻き戻る
        guard (0..<limits.maxDuration).contains(ongoing.elapsed(at: device.uptime)),
              (0...limits.continuationWindow).contains(device.now.timeIntervalSince(lastPoint.time))
        else { return nil }
        return ongoing
    }

    /// 途切れた記録を終わりにし、保存期間を過ぎた記録を消す。読めない記録は、消して作り直せるようにする
    func tidyRecords() {
        saveUnsavedEnding()
        do {
            for track in try store.sessions() where track.id != ongoing?.id { try tidy(track) }
            try store.deleteCameraRecords(usedBefore: device.now - limits.retention)
        } catch TrackStoreError.unreadable {
            discardOngoing()
            try? store.eraseRecords()
            dependencies.notices.add(.unreadable)
        } catch {
            // 今だけ読めないときや保存できないときは、次にアプリを開いたときにもう一度試す
        }
    }

    func tidy(_ track: StoredTrack) throws {
        var info = track.info
        if info.endedAt == nil {
            info = info.ended(at: try store.lastPoint(of: track.id)?.time ?? info.startedAt, reason: .interrupted)
            try store.update(info, of: track.id)
            dependencies.notices.add(.interrupted)
        }
        if let endedAt = info.endedAt, device.now.timeIntervalSince(endedAt) > limits.retention {
            try store.delete(track.id)
        }
    }
}

private extension SessionInfo {
    var duration: TimeInterval { endedAt?.timeIntervalSince(startedAt) ?? 0 }
}
