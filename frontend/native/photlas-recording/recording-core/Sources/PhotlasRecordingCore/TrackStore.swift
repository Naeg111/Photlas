import Foundation

public enum TrackStoreError: Error, Equatable {
    /// 鍵がない・ファイルが壊れたなどで、もう読めない。消して作り直すしかない
    case unreadable
    /// 今だけ読めない。あとで読めるので、消さない
    case unavailable
    /// 空き容量がないなどで、保存できない
    case cannotSave
    /// 消された記録を指している
    case sessionNotFound
}

/// 位置の記録の保管場所。端末の中だけに、暗号化して保存する。
///
/// - 記録1回ごと（カメラの記録は1件ごと）に別の鍵を作り、親の鍵で包んで保存する。消すときは、その鍵も消す
/// - ログアウトの処理は別のスレッドから呼ぶので、ロックで順番を守る
public final class TrackStore: @unchecked Sendable {
    private static let recordsFileName = "records.sqlite"
    private static let explainedMarkFileName = "explained"

    private let folder: URL
    private let parentKey: any ParentKeyStoring
    private let lock = NSLock()

    private var opened: OpenedRecords?

    /// - Parameter folder: 記録だけを入れるフォルダ。なければ作る
    public init(folder: URL, parentKey: any ParentKeyStoring) {
        self.folder = folder
        self.parentKey = parentKey
    }

    // MARK: - 記録

    public func sessions() throws -> [StoredTrack] {
        try withRecords(orWhenNone: []) { try $0.sessions() }
    }

    func createSession(_ info: SessionInfo) throws -> Int64 {
        try locked { try openRecords().createSession(info) }
    }

    func update(_ info: SessionInfo, of id: Int64) throws {
        try withRecords(of: id) { try $0.update(info, of: id) }
    }

    func append(_ point: TrackPoint, to id: Int64) throws {
        try withRecords(of: id) { try $0.append(point, to: id) }
    }

    /// 照合（Spec#165）で使う。画面側には渡さない
    func points(of id: Int64) throws -> [TrackPoint] {
        try withRecords(of: id) { try $0.points(of: id) }
    }

    func lastPoint(of id: Int64) throws -> TrackPoint? {
        try withRecords(of: id) { try $0.lastPoint(of: id) }
    }

    func wrappedKey(of id: Int64) throws -> Data {
        try withRecords(of: id) { try $0.wrappedKey(of: id) }
    }

    func delete(_ id: Int64) throws {
        try withRecords(of: id) { try $0.delete(id) }
    }

    // MARK: - カメラの記録（Spec#165）

    /// 古い順に返す
    func cameraRecords() throws -> [StoredCameraRecord] {
        try withRecords(orWhenNone: []) { try $0.cameraRecords() }
    }

    /// 前の記録を消して、新しく保存する
    @discardableResult
    func save(_ record: CameraRecord, replacing oldIDs: [Int64]) throws -> Int64 {
        try locked { try openRecords().save(record, replacing: oldIDs) }
    }

    func deleteCameraRecords(usedBefore time: Date) throws {
        try withRecords(orWhenNone: ()) { records in
            let ids = try records.cameraRecords().filter { $0.record.usedAt < time }.map(\.id)
            if !ids.isEmpty { try records.deleteCameraRecords(ids) }
        }
    }

    func wrappedKey(ofCameraRecord id: Int64) throws -> Data {
        try withRecords(orWhenNone: Data()) { try $0.wrappedKey(ofCameraRecord: id) }
    }

    // MARK: - 開く・閉じる

    public var hasRecords: Bool { exists(Self.recordsFileName) }

    func close() {
        lock.withLock { closeRecords() }
    }

    // MARK: - まとめて消す

    /// カメラの記録も含むすべての記録を、ファイルと親の鍵ごと消す。説明画面の印は残す
    func eraseRecords() throws {
        try locked { try removeRecords() }
    }

    /// ログインが終わるときに、記録と説明画面の印をすべて消す
    public func eraseEverything() throws {
        try locked {
            // 片方が消せなくても、もう片方は消す
            let recordsResult = Result { try removeRecords() }
            try remove(Self.explainedMarkFileName)
            try recordsResult.get()
        }
    }

    /// ログインしていないのに残っていてはいけないものがあるか
    var hasLeftovers: Bool {
        hasRecords || isExplained || (try? parentKey.load()) != nil
    }

    // MARK: - 説明画面の印

    /// 記録を始める前の説明画面を出したか
    public var isExplained: Bool { exists(Self.explainedMarkFileName) }

    public func markExplained() throws {
        try locked {
            try prepareFolder()
            try Data().write(to: url(of: Self.explainedMarkFileName))
        }
    }
}

private extension TrackStore {
    func url(of fileName: String) -> URL { folder.appendingPathComponent(fileName) }
    func exists(_ fileName: String) -> Bool { FileManager.default.fileExists(atPath: url(of: fileName).path) }

    func remove(_ fileName: String) throws {
        guard exists(fileName) else { return }
        try FileManager.default.removeItem(at: url(of: fileName))
    }

    /// 記録のファイルがまだなければ、作らずに `none` を返す
    func withRecords<Result>(orWhenNone none: Result, _ work: (OpenedRecords) throws -> Result) throws -> Result {
        try locked { hasRecords ? try work(openRecords()) : none }
    }

    func withRecords<Result>(of id: Int64, _ work: (OpenedRecords) throws -> Result) throws -> Result {
        try locked {
            guard hasRecords else { throw TrackStoreError.sessionNotFound }
            return try work(openRecords())
        }
    }

    /// 順番を守って実行し、SQLite などのエラーを `TrackStoreError` にそろえる
    func locked<Result>(_ work: () throws -> Result) throws -> Result {
        try lock.withLock {
            do {
                return try work()
            } catch let error as TrackStoreError {
                throw error
            } catch let failure as SQLiteDatabase.Failure where failure.isCorruption {
                throw TrackStoreError.unreadable
            } catch {
                throw TrackStoreError.cannotSave
            }
        }
    }

    /// 記録のファイルがなければ作る。読むだけのときは、先に `withRecords` でファイルがあるかを確かめる
    func openRecords() throws -> OpenedRecords {
        if let opened { return opened }
        try prepareFolder()
        let isNew = !hasRecords
        let key = try isNew ? makeParentKey() : loadParentKey()
        let database = try SQLiteDatabase(url: url(of: Self.recordsFileName))
        let records = try OpenedRecords(database: database, parentKey: key, isNew: isNew)
        opened = records
        return records
    }

    func loadParentKey() throws -> Data {
        let key: Data?
        do { key = try parentKey.load() } catch { throw TrackStoreError.unavailable }
        guard let key else { throw TrackStoreError.unreadable }
        return key
    }

    func makeParentKey() throws -> Data {
        let key = RecordCipher.makeKey()
        try parentKey.save(key)
        return key
    }

    func closeRecords() {
        opened?.database.close()
        opened = nil
    }

    func removeRecords() throws {
        closeRecords()
        // 先に鍵を消す。ファイルを消せなくても、もう読めない。鍵を消せなくても、ファイルは消す
        let keyResult = Result { try parentKey.clear() }
        // 控えのファイルを先に消す。本体が残っているうちは「記録がある」と分かり、次の機会に消し直せる
        for suffix in ["-journal", "-wal", "-shm", ""] { try remove(Self.recordsFileName + suffix) }
        try keyResult.get()
    }

    /// 保存し直すとバックアップ除外の印が外れることがあるので、開くたびに付け直す
    func prepareFolder() throws {
        var attributes: [FileAttributeKey: Any] = [:]
        #if os(iOS)
        // 画面をロックしている間も書き込むため
        attributes[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        #endif
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: attributes)
        if !attributes.isEmpty { try FileManager.default.setAttributes(attributes, ofItemAtPath: folder.path) }

        var markedFolder = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try markedFolder.setResourceValues(values)
    }
}
