import Foundation
import UniformTypeIdentifiers

/// OS の画面で選んだ写真1枚
public struct PickedPhoto: Sendable {
    /// 照合するときに使う番号
    public let id: String
    public let url: URL
    public let name: String
    public let mimeType: String
    public let byteCount: Int
}

public struct PickedPhotos: Sendable {
    /// 時刻合わせ QR の写真は含まない
    public let photos: [PickedPhoto]
    /// 読み取れた時刻合わせ QR の枚数
    public let timeQRCount: Int
    /// カメラの日付が大きくずれていて、使えない QR があったか
    public let hasLargeClockGap: Bool

    static let none = PickedPhotos(photos: [], timeQRCount: 0, hasLargeClockGap: false)
}

/// 投稿画面で選んだ写真の、受け取りから後始末まで（Spec#165 の 3.1・3.2）
public actor PhotoSelection {
    public nonisolated let matcher: PhotoMatcher
    private let inbox: PhotoInbox
    private var files: [String: URL] = [:]
    /// 閉じた回数。読み取っている途中で閉じられたことに気づくために使う
    private var closeCount = 0
    private(set) var isReceiving = false

    public init(inbox: PhotoInbox, matcher: PhotoMatcher) {
        self.inbox = inbox
        self.matcher = matcher
    }

    /// 選んだ写真を受け取る。時刻合わせ QR の写真は、読み取ったら消す
    public func receive(_ incoming: [PhotoInbox.File]) async -> PickedPhotos {
        isReceiving = true
        defer { isReceiving = false }
        let closeCount = closeCount
        var ordinary: [(file: PhotoInbox.File, details: PhotoDetails)] = []
        var (timeQRCount, hasLargeClockGap) = (0, false)
        for file in incoming {
            // ほかの処理（閉じるなど）が入れるように、1枚ごとに譲る
            await Task.yield()
            guard closeCount == self.closeCount else { return .none }
            let details = PhotoReader.details(of: file.url)
            guard let isUsable = await learnTimeQR(in: file, details) else {
                ordinary.append((file, details))
                continue
            }
            inbox.remove(file.url)
            if isUsable { timeQRCount += 1 } else { hasLargeClockGap = true }
        }

        let ids = await matcher.add(ordinary.map(\.details))
        guard closeCount == self.closeCount else {
            await matcher.remove(ids)
            return .none
        }
        let photos = zip(ids, ordinary).map { PickedPhoto(id: $0, file: $1.file) }
        for photo in photos { files[photo.id] = photo.url }
        return PickedPhotos(photos: photos, timeQRCount: timeQRCount, hasLargeClockGap: hasLargeClockGap)
    }

    /// 一覧から外した写真の、ファイルも消す
    public func remove(_ ids: [String]) async {
        await matcher.remove(ids)
        for id in ids { if let url = files.removeValue(forKey: id) { inbox.remove(url) } }
    }

    /// ログアウトと照合が重なり、消したあとに保存されたカメラの記録があれば、それも消す
    public func loginDidEnd() async {
        await close()
        await matcher.forgetCameras()
    }

    /// 投稿画面を閉じたとき
    public func close() async {
        closeCount += 1
        await matcher.reset()
        files = [:]
        inbox.removeAll()
    }

    /// - Returns: 使える QR か。QR が写っていないか、読み取れず、ふつうの写真として扱うなら nil
    private func learnTimeQR(in file: PhotoInbox.File, _ details: PhotoDetails) async -> Bool? {
        guard let takenAt = details.takenAt, let qrTime = PhotoReader.timeQR(in: file.url) else { return nil }
        return try? await matcher.learn(TimeQRReading(camera: details.camera, takenAt: takenAt, qrTime: qrTime))
    }
}

private extension PickedPhoto {
    init(id: String, file: PhotoInbox.File) {
        self.init(
            id: id, url: file.url, name: file.name,
            mimeType: UTType(filenameExtension: file.url.pathExtension)?.preferredMIMEType ?? "",
            byteCount: (try? file.url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        )
    }
}
