import CryptoKit
import Foundation

/// 記録の中身を1件ずつ暗号化する（AES-GCM）
struct RecordCipher {
    private let key: SymmetricKey

    init(key: Data) {
        self.key = SymmetricKey(data: key)
    }

    static func makeKey() -> Data {
        SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    }

    /// - Parameter place: どこに置く中身か。別の場所の暗号文と入れ替えられたら、読むときに気づけるようにする
    func seal(_ content: Data, for place: String) throws -> Data {
        // 長さを指定しない nonce なので、combined は必ず値を持つ
        guard let sealed = try AES.GCM.seal(content, using: key, authenticating: Data(place.utf8)).combined else {
            throw TrackStoreError.cannotSave
        }
        return sealed
    }

    func open(_ sealed: Data, for place: String) throws -> Data {
        do {
            return try AES.GCM.open(.init(combined: sealed), using: key, authenticating: Data(place.utf8))
        } catch {
            throw TrackStoreError.unreadable
        }
    }

    func seal<Value: Encodable>(value: Value, for place: String) throws -> Data {
        try seal(JSONEncoder().encode(value), for: place)
    }

    func open<Value: Decodable>(_ type: Value.Type, from sealed: Data, for place: String) throws -> Value {
        let content = try open(sealed, for: place)
        guard let value = try? JSONDecoder().decode(type, from: content) else { throw TrackStoreError.unreadable }
        return value
    }
}
