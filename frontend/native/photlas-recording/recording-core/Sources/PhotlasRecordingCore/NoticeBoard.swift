import Foundation

/// 利用者に知らせること。名前は画面側でも使うので、変えない
public enum RecordingNotice: String, Codable, Sendable {
    case timeLimit
    case battery
    case interrupted
    case cannotSave
    case locationSettingsChanged
    case simulatedLocation
    /// 記録中にログインが切れたので、止めて消した
    case loginExpired
    /// 記録を読めなくなったので、消した
    case unreadable

    /// 自分で止めたときは、知らせることがない
    init?(_ reason: EndReason) {
        self.init(rawValue: reason.rawValue)
    }
}

/// 次にアプリを開いたときに出す知らせを、取っておく場所。
///
/// ログインが切れて記録を消したことも知らせるので、記録とは別のファイルに置き、記録を消しても残す。
/// 位置や時刻は入れない。
@MainActor
public final class NoticeBoard {
    private let folder: URL
    private var file: URL { folder.appendingPathComponent("notices.json") }

    public init(folder: URL) {
        self.folder = folder
    }

    var notices: [RecordingNotice] {
        guard let content = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([RecordingNotice].self, from: content)) ?? []
    }

    /// 同じ知らせは、1つにまとめる
    func add(_ notice: RecordingNotice) {
        guard !notices.contains(notice) else { return }
        save(notices + [notice])
    }

    func remove(_ notice: RecordingNotice) {
        save(notices.filter { $0 != notice })
    }

    func takeAll() -> [RecordingNotice] {
        let taken = notices
        save([])
        return taken
    }

    /// 保存できなくても、記録の処理は止めない。知らせが出ないだけで済む
    private func save(_ notices: [RecordingNotice]) {
        guard !notices.isEmpty else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? JSONEncoder().encode(notices).write(to: file, options: .atomic)
    }
}
