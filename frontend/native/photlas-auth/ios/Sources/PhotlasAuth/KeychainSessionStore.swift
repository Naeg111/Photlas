import Foundation
import PhotlasAuthCore
import Security

/// キーチェーンを読み書きできなかったとき
struct KeychainError: Error {
    let status: OSStatus
}

/// ログインの情報を、iOS の安全な保管場所（キーチェーン）に保存する。
struct KeychainSessionStore: SessionStoring {
    private static let itemQuery: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "jp.photlas.app.auth",
        kSecAttrAccount: "session"
    ]

    func load() throws -> StoredSession? {
        var query = Self.itemQuery
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw KeychainError(status: status) }
        // 中身が読めない形なら、ログインしていないものとして扱う
        return try? JSONDecoder().decode(StoredSession.self, from: data)
    }

    func save(_ session: StoredSession) throws {
        let attributes: [CFString: Any] = [
            kSecValueData: try JSONEncoder().encode(session),
            // 「この端末だけ」にして、バックアップや機種変更で別の端末に移らないようにする
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(Self.itemQuery as CFDictionary, attributes as CFDictionary)
        guard status == errSecItemNotFound else { return try Self.check(status) }

        let newItem = Self.itemQuery.merging(attributes) { $1 }
        try Self.check(SecItemAdd(newItem as CFDictionary, nil))
    }

    func clear() throws {
        let status = SecItemDelete(Self.itemQuery as CFDictionary)
        if status != errSecItemNotFound { try Self.check(status) }
    }

    private static func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }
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
