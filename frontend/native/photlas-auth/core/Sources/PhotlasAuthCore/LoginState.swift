import Foundation

/// ログインの終わり方
public enum LoginEnd: Sendable {
    /// 自分でログアウトした、別のログインに替えた など
    case byUser
    /// 更新用トークンが無効になった、メールアドレスを変えた など、利用者がログアウトを選んでいない
    case expired
}

/// ログインしているかを、保管場所から確かめる。
///
/// 画面側の判定に頼らずに確かめたい、ほかのネイティブの処理（位置の記録）で使う。
public struct LoginState: Sendable {
    private let store: any SessionStoring
    private let installMarker: any InstallMarking

    public init(store: any SessionStoring, installMarker: any InstallMarking) {
        self.store = store
        self.installMarker = installMarker
    }

    /// 保管場所を今だけ読めないときは、エラーを投げる。「ログインしていない」とは区別する
    public func isLoggedIn() throws -> Bool {
        // 端末を起動したあとロックを解除するまでは、目印も読めない。先に保管場所を読み、そのときはここで抜ける
        let hasSession = try store.load() != nil
        return hasSession && installMarker.hasMark
    }
}

/// ログインの情報を消す直前に行う処理を、ほかのプラグインから受け付ける
public final class LoginEndHandlers: @unchecked Sendable {
    public typealias Handler = @Sendable (LoginEnd) -> Void

    private let lock = NSLock()
    private var handlers: [Handler] = []

    public init() {}

    public func add(_ handler: @escaping Handler) {
        lock.withLock { handlers.append(handler) }
    }

    public func run(_ end: LoginEnd) {
        for handler in lock.withLock({ handlers }) { handler(end) }
    }
}
