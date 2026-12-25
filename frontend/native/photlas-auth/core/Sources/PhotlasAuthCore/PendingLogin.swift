import Foundation

/// 始めたけれど、まだ終わっていない Google・LINE のログイン。
///
/// ログインの画面を出している間にアプリが閉じられても続けられるよう、端末の安全な場所に保存する。
public struct PendingLogin: Codable, Sendable, Equatable {
    private static let lifetime: TimeInterval = 10 * 60

    let codeVerifier: String
    let startedAt: Date

    /// 時計が始めたときより前に戻っていれば、期限を確かめられないので、切れているとみなす。
    func isExpired(at now: Date) -> Bool {
        !(0..<Self.lifetime).contains(now.timeIntervalSince(startedAt))
    }
}

/// 途中のログインの保管場所（iOS ではキーチェーン）
public protocol PendingLoginStoring: Sendable {
    func load() throws -> PendingLogin?
    func save(_ pending: PendingLogin) throws
    func clear() throws
}
