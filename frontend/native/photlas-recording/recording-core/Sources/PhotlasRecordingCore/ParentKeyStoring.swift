import Foundation

/// 親の鍵（記録ごとの鍵を包む鍵）の保管場所。iOS ではキーチェーン
public protocol ParentKeyStoring: Sendable {
    /// 保存されていなければ nil。今だけ読めないとき（端末を起動したあと、まだロックを解除していないときなど）は、エラーを投げる
    func load() throws -> Data?
    func save(_ key: Data) throws
    func clear() throws
}
