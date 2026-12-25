import Foundation
import Security

/// キーチェーンを読み書きできなかったとき
struct KeychainError: Error {
    let status: OSStatus
}

/// iOS の安全な保管場所（キーチェーン）の中の1件
struct KeychainItem<Value: Codable & Sendable>: Sendable {
    /// 同じアプリの中で、ほかの1件と見分ける名前
    let account: String

    private var query: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "jp.photlas.app.auth",
            kSecAttrAccount: account
        ]
    }

    func load() throws -> Value? {
        var searchQuery = query
        searchQuery[kSecReturnData] = true
        searchQuery[kSecMatchLimit] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(searchQuery as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw KeychainError(status: status) }
        // 中身が読めない形なら、保存されていないものとして扱う
        return try? JSONDecoder().decode(Value.self, from: data)
    }

    func save(_ value: Value) throws {
        let attributes: [CFString: Any] = [
            kSecValueData: try JSONEncoder().encode(value),
            // 「この端末だけ」にして、バックアップや機種変更で別の端末に移らないようにする
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        guard status == errSecItemNotFound else { return try Self.check(status) }

        let newItem = query.merging(attributes) { $1 }
        try Self.check(SecItemAdd(newItem as CFDictionary, nil))
    }

    func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecItemNotFound { try Self.check(status) }
    }

    private static func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }
}
