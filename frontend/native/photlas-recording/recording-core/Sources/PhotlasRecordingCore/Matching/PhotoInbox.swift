import Foundation

/// 選んだ写真を、投稿が終わるまで置いておく場所。大きな写真を画面側に直接渡すと、メモリが足りなくなることがあるため
public struct PhotoInbox: Sendable {
    /// 置いた写真1枚
    public struct File: Sendable {
        let url: URL
        /// 写真アプリでの名前
        let name: String
    }

    private let folder: URL

    /// - Parameter folder: 選んだ写真だけを入れるフォルダ。なければ作る
    public init(folder: URL) {
        self.folder = folder
    }

    /// OS から受け取ったファイルを写す。受け取ったファイルは OS がすぐに消すので、その場で呼ぶ
    public func accept(_ original: URL, name: String?) throws -> File {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let fileExtension = original.pathExtension.lowercased()
        let url = folder.appending(path: "\(UUID().uuidString).\(fileExtension)")
        try FileManager.default.copyItem(at: original, to: url)
        return File(url: url, name: "\(name ?? "photo").\(fileExtension)")
    }

    func remove(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
    }

    /// すべて消す。前にアプリが途中で終わったときの残り物も消える
    public func removeAll() {
        try? FileManager.default.removeItem(at: folder)
    }
}
