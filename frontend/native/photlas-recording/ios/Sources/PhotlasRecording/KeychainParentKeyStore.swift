import Foundation
import PhotlasAuth
import PhotlasRecordingCore

/// 親の鍵を、この端末のキーチェーンだけに置く。バックアップや機種変更では移らない
struct KeychainParentKeyStore: ParentKeyStoring {
    // 前の版が保存した記録を読めなくなるので、名前を変えない
    private let item = KeychainItem<Data>(service: "jp.photlas.app.recording", account: "parentKey")

    func load() throws -> Data? { try item.load() }
    func save(_ key: Data) throws { try item.save(key) }
    func clear() throws { try item.clear() }
}
