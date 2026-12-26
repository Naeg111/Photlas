import Foundation

/// 選んだ写真を位置の記録と照らし合わせて、撮影場所を推定する（Spec#165）。
///
/// 画面に悪いスクリプトが入り込んでも、好きな時刻の位置を聞き出せないようにする。
/// - 写真も質問の答えも、ここで出した番号でだけ受け取る。時刻や時差の値は受け取らない
/// - 質問と選び直しは、OS の画面で写真を選んだ回ごとに、1つのカメラ・日につき1回までにする
public actor PhotoMatcher {
    private let store: TrackStore
    private let now: @Sendable () -> Date

    private var photos: [String: ListedPhoto] = [:]
    private var groups: [PhotoGroup.Key: PhotoGroup] = [:]
    private var run: Run?
    private var photoCounter = 0

    /// 1回の照合。質問が出るたびに止まり、答えを受け取ると続きから進む
    private struct Run {
        var waiting: [PhotoGroup.Key]
        /// 結果を返す写真
        var touched: Set<String>
        var question: ClockQuestion?
    }

    public init(store: TrackStore, now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.now = now
    }

    // MARK: - 写真を選ぶ・外す

    /// OS の画面で選んだ写真を受け取り、番号を付ける。質問と選び直しを、もう一度できるようにする
    public func add(_ details: [PhotoDetails]) -> [String] {
        run = nil
        for key in groups.keys { startNewPick(of: key) }
        return details.map { details in
            let id = UUID().uuidString
            photoCounter += 1
            photos[id] = ListedPhoto(order: photoCounter, details: details)
            return id
        }
    }

    /// 読み取った時刻合わせ QR を覚える。投稿をやめても残す
    /// - Returns: 使えるか。カメラの日付が大きくずれていれば、覚えずに false を返す
    public func learn(_ reading: TimeQRReading) throws -> Bool {
        let gap = CameraRecord.ClockGap(camera: reading.camera, takenAt: reading.takenAt, qrTime: reading.qrTime, usedAt: now())
        guard UTCOffset(rounding: gap.shift) != nil else { return false }
        var memory = try CameraMemory(store: store, now: now())
        memory.keep(gap)
        return true
    }

    /// 利用者が一覧から外した写真を忘れる
    public func remove(_ ids: [String]) {
        for id in ids { photos[id] = nil }
    }

    /// 投稿画面を閉じたときに、すべて忘れる
    public func reset() {
        photos = [:]
        groups = [:]
        run = nil
    }

    func forgetCameras() {
        try? store.deleteCameraRecords(usedBefore: .distantFuture)
    }

    // MARK: - 照合

    /// - Parameter ids: 新しく照合する写真。QR だけを足したときは空にする
    public func match(_ ids: [String]) throws -> MatchStep {
        guard ids.allSatisfy({ photos[$0] != nil }) else { throw PhotoMatcherError.unknownID }
        for id in ids { photos[id]?.isListed = true }

        let session = try MatchSession(store: store, now: now())
        let newKeys = Set(ids.compactMap { photos[$0]?.groupKey })
        let keys = Set(listedPhotos.compactMap(\.value.groupKey)).filter { newKeys.contains($0) || hasNewTimeQR($0, in: session) }
        var run = run ?? Run(waiting: [], touched: [], question: nil)
        run.touched.formUnion(ids)
        run.waiting += keys.subtracting(run.waiting).sorted()
        self.run = run
        return try proceed(session)
    }

    /// - Parameter optionID: 答えずに閉じたら nil
    public func answer(_ questionID: String, with optionID: String?) throws -> MatchStep {
        guard let question = run?.question, question.id == questionID, let key = run?.waiting.first else {
            throw PhotoMatcherError.unknownID
        }
        if let optionID {
            guard let option = question.options.first(where: { $0.id == optionID }) else { throw PhotoMatcherError.unknownID }
            groups[key, default: PhotoGroup()].chosenOffset = option.offset
        } else {
            groups[key, default: PhotoGroup()].isDeclined = true
        }
        run?.question = nil
        return try proceed(MatchSession(store: store, now: now()))
    }

    /// 確認画面で、カメラの時計を選び直す。そのカメラ・その日の写真を、すべて照合し直す
    public func reselect(_ choiceID: String, with optionID: String) throws -> MatchStep {
        guard run == nil, let key = groups.first(where: { $0.value.choice?.id == choiceID })?.key,
              let option = groups[key]?.choice?.options.first(where: { $0.id == optionID })
        else { throw PhotoMatcherError.unknownID }

        groups[key]?.reselect(option.offset)
        let ids = listedPhotos.filter { $0.value.groupKey == key && !$0.value.usesTimeQR }.map(\.key)
        for id in ids { photos[id]?.clock = nil }
        run = Run(waiting: [key], touched: Set(ids), question: nil)
        return try proceed(MatchSession(store: store, now: now()))
    }
}

// MARK: - 進め方

private extension PhotoMatcher {
    var listedPhotos: [(key: String, value: ListedPhoto)] {
        photos.filter(\.value.isListed).sorted { $0.value < $1.value }
    }

    func listedPhotos(in key: PhotoGroup.Key) -> [(key: String, value: ListedPhoto)] {
        listedPhotos.filter { $0.value.groupKey == key }
    }

    /// 一覧に残っている写真があれば、その時計の決め方を引き継ぐ。なければ、決め直す
    func startNewPick(of key: PhotoGroup.Key) {
        let members = listedPhotos(in: key)
        guard members.contains(where: \.value.isMatched) else {
            for (id, _) in members { photos[id]?.clock = nil }
            groups[key] = nil
            return
        }
        groups[key]?.startNewPick()
    }

    func hasNewTimeQR(_ key: PhotoGroup.Key, in session: MatchSession) -> Bool {
        listedPhotos(in: key).contains { _, photo in
            guard let gap = session.usableGap(for: photo.details) else { return false }
            return photo.clock != .timeQR(shift: gap.shift)
        }
    }

    func proceed(_ session: MatchSession) throws -> MatchStep {
        var session = session
        while let key = run?.waiting.first {
            if let question = run?.question ?? decide(key, in: &session) {
                run?.question = question
                return .question(question)
            }
            run?.waiting.removeFirst()
        }
        let result = try makeResult(session)
        run = nil
        return .done(result)
    }

    /// 1つのカメラ・日の写真の時計を決める。決まらなければ、質問を返す
    func decide(_ key: PhotoGroup.Key, in session: inout MatchSession) -> ClockQuestion? {
        applyTimeQR(key, in: &session)
        guard !undecidedPhotos(in: key).isEmpty, groups[key]?.isDeclined != true else { return nil }

        let rules = session.rules(for: key)
        var group = groups[key] ?? PhotoGroup()
        group.candidates = (group.candidates + rules.candidates + undecidedPhotos(in: key).compactMap(\.value.details.offset)).uniqued()
        if group.chosenOffset == nil { group.photoOffsets += usablePhotoOffsets(in: key, session) }
        defer { groups[key] = group }

        if group.isUndecided {
            switch rules.judge(undecidedPhotos(in: key).compactMap(\.value.details.takenAt)) {
            case .leaveOut: return nil
            case .use(let offset): group.chosenOffset = offset
            case .ask(let offsets): return makeQuestion(offsets, about: undecidedPhotos(in: key), in: session)
            }
        }
        apply(group, to: key, rules.phoneOffset, in: &session)
        return nil
    }

    func undecidedPhotos(in key: PhotoGroup.Key) -> [(key: String, value: ListedPhoto)] {
        listedPhotos(in: key).filter { $0.value.clock == nil }
    }

    func applyTimeQR(_ key: PhotoGroup.Key, in session: inout MatchSession) {
        for (id, photo) in listedPhotos(in: key) {
            guard let gap = session.usableGap(for: photo.details), photo.clock != .timeQR(shift: gap.shift) else { continue }
            photos[id]?.clock = .timeQR(shift: gap.shift)
            run?.touched.insert(id)
            session.memory.keep(gap)
            guard let offset = UTCOffset(rounding: gap.shift), let phoneOffset = session.rules(for: key).phoneOffset else { continue }
            session.memory.confirm(offset, of: key.camera, phoneOffset: phoneOffset)
        }
    }

    /// 写真に書かれた時差のうち、記録に入る写真があるもの。
    /// 地域の設定を変えずに時刻だけ合わせ直したカメラでは、間違った値になっているので、1枚も入らなければ使わない
    func usablePhotoOffsets(in key: PhotoGroup.Key, _ session: MatchSession) -> [UTCOffset] {
        let undecided = undecidedPhotos(in: key).map(\.value.details)
        return undecided.compactMap(\.offset).uniqued().filter { offset in
            session.timeline.count(undecided.filter { $0.offset == offset }.compactMap(\.takenAt), offset: offset) > 0
        }
    }

    /// 決めた時差を写真に当てはめ、記録に入る写真があれば、確定の記録として保存する
    func apply(_ group: PhotoGroup, to key: PhotoGroup.Key, _ phoneOffset: UTCOffset?, in session: inout MatchSession) {
        for (id, photo) in undecidedPhotos(in: key) {
            guard let time = photo.details.takenAt, let offset = group.offset(for: photo.details) else { continue }
            photos[id]?.clock = .offset(offset)
            if let phoneOffset, session.timeline.count([time], offset: offset) > 0 {
                session.memory.confirm(offset, of: key.camera, phoneOffset: phoneOffset)
            }
        }
    }
}

// MARK: - 結果

private extension PhotoMatcher {
    func makeResult(_ session: MatchSession) throws -> MatchResult {
        var session = session
        let touched = run?.touched ?? []
        var matched: [MatchedPhoto] = []
        var unmatchedIDs: [String] = []
        for (id, photo) in listedPhotos where touched.contains(id) {
            let result = try session.match(photo, id: id)
            photos[id]?.isMatched = result != nil
            if let result { matched.append(result) } else { unmatchedIDs.append(id) }
        }
        let usesTimeQR = matched.contains { photos[$0.photoID]?.usesTimeQR == true }
        forgetDeclinedPhotos()
        return MatchResult(
            matched: matched, unmatchedIDs: unmatchedIDs, clockChoices: makeClockChoices(session), usesTimeQR: usesTimeQR
        )
    }

    /// 答えなかった写真は、利用者が選び直すまで使わない
    func forgetDeclinedPhotos() {
        for (key, group) in groups where group.isDeclined {
            for (id, photo) in listedPhotos(in: key) where !photo.isMatched { photos[id] = nil }
        }
    }

    func makeClockChoices(_ session: MatchSession) -> [ClockQuestion] {
        groups.keys.sorted().compactMap { key in
            let members = listedPhotos(in: key).filter { !$0.value.usesTimeQR }
            let group = groups[key] ?? PhotoGroup()
            let canReselect = !group.hasReselected && group.candidates.count > 1 && members.contains(where: \.value.isMatched)
            let offsets = canReselect ? group.candidates : []
            groups[key]?.choice = canReselect ? makeQuestion(offsets, about: members, in: session) : nil
            return groups[key]?.choice
        }
    }

    func makeQuestion(
        _ offsets: [UTCOffset], about members: [(key: String, value: ListedPhoto)], in session: MatchSession
    ) -> ClockQuestion {
        let selected = members.first(where: \.value.isMatched)?.value.offset
        let times = members.compactMap(\.value.details.takenAt)
        let options = session.options(offsets, for: times, selected: selected)
        return ClockQuestion(id: UUID().uuidString, photoIDs: members.map(\.key), options: options)
    }
}
