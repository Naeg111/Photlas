import Foundation
import PhotlasAuthCore

/// ログインの情報の保管場所
struct KeychainSessionStore: SessionStoring {
    // 前の版が保存したログインを読めなくなるので、名前を変えない
    private let item = KeychainItem<StoredSession>(account: "session")

    func load() throws -> StoredSession? { try item.load() }
    func save(_ session: StoredSession) throws { try item.save(session) }
    func clear() throws { try item.clear() }
}

/// 途中のログインの保管場所
struct KeychainPendingLoginStore: PendingLoginStoring {
    private let item = KeychainItem<PendingLogin>(account: "pendingLogin")

    func load() throws -> PendingLogin? { try item.load() }
    func save(_ pending: PendingLogin) throws { try item.save(pending) }
    func clear() throws { try item.clear() }
}

/// アプリを消すと一緒に消える場所（UserDefaults）に、起動したことの目印を置く。
struct UserDefaultsInstallMarker: InstallMarking {
    private static let key = "photlas.hasLaunched"

    var hasMark: Bool { UserDefaults.standard.bool(forKey: Self.key) }

    func mark() {
        UserDefaults.standard.set(true, forKey: Self.key)
    }

    func unmark() {
        UserDefaults.standard.removeObject(forKey: Self.key)
    }
}
