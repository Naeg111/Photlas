import Foundation
import SQLite3

/// SQLite を開いて、読み書きする。同時に使わないこと（`TrackStore` が順番を守る）
final class SQLiteDatabase {
    enum Value {
        case integer(Int64)
        case blob(Data)
    }

    struct Failure: Error {
        let code: Int32
        var isCorruption: Bool { [SQLITE_CORRUPT, SQLITE_NOTADB].contains(code & 0xFF) }
    }

    /// 1行分の結果。`query` の中だけで使う
    struct Row {
        fileprivate let statement: OpaquePointer

        func integer(_ column: Int32) -> Int64 { sqlite3_column_int64(statement, column) }

        func blob(_ column: Int32) -> Data {
            guard let bytes = sqlite3_column_blob(statement, column) else { return Data() }
            return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, column)))
        }
    }

    private static let copiesValue = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private var handle: OpaquePointer?

    init(url: URL) throws {
        let status = sqlite3_open_v2(url.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
        guard status == SQLITE_OK else {
            close()
            throw Failure(code: status)
        }
    }

    deinit { close() }

    var lastInsertedID: Int64 { sqlite3_last_insert_rowid(handle) }
    var changedRowCount: Int { Int(sqlite3_changes(handle)) }

    func close() {
        sqlite3_close_v2(handle)
        handle = nil
    }

    func execute(_ sql: String, _ values: Value...) throws {
        try run(sql, values) { _ in }
    }

    func query<Result>(_ sql: String, _ values: Value..., read: (Row) throws -> Result) throws -> [Result] {
        var results: [Result] = []
        try run(sql, values) { results.append(try read($0)) }
        return results
    }

    private func run(_ sql: String, _ values: [Value], onRow: (Row) throws -> Void) throws {
        var prepared: OpaquePointer?
        let status = sqlite3_prepare_v2(handle, sql, -1, &prepared, nil)
        guard status == SQLITE_OK, let statement = prepared else { throw Failure(code: status) }
        defer { sqlite3_finalize(statement) }

        for (index, value) in values.enumerated() { try bind(value, at: Int32(index + 1), of: statement) }
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_ROW: try onRow(Row(statement: statement))
            case SQLITE_DONE: return
            case let failure: throw Failure(code: failure)
            }
        }
    }

    private func bind(_ value: Value, at index: Int32, of statement: OpaquePointer) throws {
        let status = switch value {
        case .integer(let number):
            sqlite3_bind_int64(statement, index, number)
        case .blob(let data):
            data.withUnsafeBytes {
                sqlite3_bind_blob(statement, index, $0.baseAddress, Int32($0.count), Self.copiesValue)
            }
        }
        guard status == SQLITE_OK else { throw Failure(code: status) }
    }
}
