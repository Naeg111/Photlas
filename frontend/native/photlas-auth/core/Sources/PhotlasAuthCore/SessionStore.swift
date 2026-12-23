/// 端末に保存するログインの情報。
///
/// 項目を足す・変えるときは、前の版が保存した形も読めるようにする。読めないと、アプリを更新した人が全員ログアウトになる。
public struct StoredSession: Codable, Sendable, Equatable {
    /// 更新用トークン。画面側（JavaScript）には渡さない
    public let refreshToken: String
    /// 最後に受け取った通行証。起動したときに電波がなくても、ログインした状態で始められるように残す
    public let accessToken: String
    /// 画面側が使うユーザー情報（JSON）
    public let userJSON: String

    public init(refreshToken: String, accessToken: String, userJSON: String) {
        self.refreshToken = refreshToken
        self.accessToken = accessToken
        self.userJSON = userJSON
    }
}

/// ログインの情報の保管場所（iOS ではキーチェーン）
public protocol SessionStoring: Sendable {
    /// 保存されていなければ nil を返す。読めない状態（端末の再起動の直後など）なら例外を投げる。
    func load() throws -> StoredSession?
    func save(_ session: StoredSession) throws
    func clear() throws
}

/// このアプリを入れてから、一度でも起動したかの目印。
///
/// iOS は、アプリを消してもキーチェーンの中身が残る。アプリと一緒に消える場所に目印を置き、
/// 目印がなければ入れ直したとみなして、前のログインを消す。
public protocol InstallMarking: Sendable {
    var hasMark: Bool { get }
    func mark()
    /// 目印を外す。次に起動したときに「入れ直した」とみなされ、残っているログインが消える
    func unmark()
}
