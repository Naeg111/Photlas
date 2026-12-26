import Foundation

/// 開いている記録のファイル。`TrackStore` のロックの中だけで使う
final class OpenedRecords {
    let database: SQLiteDatabase
    private let parentCipher: RecordCipher
    /// 点を保存するたびに鍵を包みから取り出さなくて済むよう、覚えておく
    private var ciphers: [Int64: RecordCipher] = [:]

    init(database: SQLiteDatabase, parentKey: Data, isNew: Bool, formatVersion: Int64) throws {
        self.database = database
        parentCipher = RecordCipher(key: parentKey)

        // 消した中身を上書きし、復元できないようにする
        try database.execute("PRAGMA secure_delete = ON")
        // 点ごとに保存するので、書き込みが軽い方式にする。アプリが急に終了しても、保存した点は残る
        try database.execute("PRAGMA journal_mode = WAL")
        try database.execute("PRAGMA synchronous = NORMAL")
        if isNew {
            try makeTables(formatVersion: formatVersion)
        } else {
            try checkFormat(formatVersion)
        }
    }

    func sessions() throws -> [StoredTrack] {
        let rows = try database.query(
            """
            SELECT id, body, (SELECT COUNT(*) FROM points WHERE session_id = sessions.id) FROM sessions ORDER BY id
            """
        ) { (id: $0.integer(0), body: $0.blob(1), pointCount: Int($0.integer(2))) }
        return try rows.map {
            let info = try cipher(of: $0.id).open(SessionInfo.self, from: $0.body, for: Place.session($0.id))
            return StoredTrack(id: $0.id, info: info, pointCount: $0.pointCount)
        }
    }

    func createSession(_ info: SessionInfo) throws -> Int64 {
        let key = RecordCipher.makeKey()
        let cipher = RecordCipher(key: key)
        return try inTransaction {
            // 暗号文に番号を結び付けるので、先に番号を決める
            try database.execute("INSERT INTO sessions (wrapped_key, body) VALUES (?, ?)", .blob(Data()), .blob(Data()))
            let id = database.lastInsertedID
            try database.execute(
                "UPDATE sessions SET wrapped_key = ?, body = ? WHERE id = ?",
                .blob(try parentCipher.seal(key, for: Place.key(id))),
                .blob(try cipher.seal(value: info, for: Place.session(id))),
                .integer(id)
            )
            ciphers[id] = cipher
            return id
        }
    }

    func update(_ info: SessionInfo, of id: Int64) throws {
        let body = try cipher(of: id).seal(value: info, for: Place.session(id))
        try database.execute("UPDATE sessions SET body = ? WHERE id = ?", .blob(body), .integer(id))
    }

    func append(_ point: TrackPoint, to id: Int64) throws {
        let body = try cipher(of: id).seal(value: point, for: Place.point(of: id))
        try database.execute("INSERT INTO points (session_id, body) VALUES (?, ?)", .integer(id), .blob(body))
    }

    func points(of id: Int64) throws -> [TrackPoint] {
        try openPoints(of: id, database.query("SELECT body FROM points WHERE session_id = ? ORDER BY id", .integer(id)) { $0.blob(0) })
    }

    func lastPoint(of id: Int64) throws -> TrackPoint? {
        let sql = "SELECT body FROM points WHERE session_id = ? ORDER BY id DESC LIMIT 1"
        return try openPoints(of: id, database.query(sql, .integer(id)) { $0.blob(0) }).first
    }

    func wrappedKey(of id: Int64) throws -> Data {
        let keys = try database.query("SELECT wrapped_key FROM sessions WHERE id = ?", .integer(id)) { $0.blob(0) }
        guard let key = keys.first else { throw TrackStoreError.sessionNotFound }
        return key
    }

    func delete(_ id: Int64) throws {
        ciphers[id] = nil
        try inTransaction {
            try database.execute("DELETE FROM points WHERE session_id = ?", .integer(id))
            try database.execute("DELETE FROM sessions WHERE id = ?", .integer(id))
        }
        // 控えのファイル（-wal）に残っている、消す前の中身もなくす
        _ = try database.query("PRAGMA wal_checkpoint(TRUNCATE)") { _ in }
    }
}

private extension OpenedRecords {
    /// 暗号文がどこの中身かを表す名前。保存した記録を読めなくなるので、変えない
    enum Place {
        static func key(_ id: Int64) -> String { "key:\(id)" }
        static func session(_ id: Int64) -> String { "session:\(id)" }
        static func point(of id: Int64) -> String { "point:\(id)" }
    }

    func makeTables(formatVersion: Int64) throws {
        try inTransaction {
            // AUTOINCREMENT にして、消した記録の番号を使い回さない
            try database.execute(
                "CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, wrapped_key BLOB NOT NULL, body BLOB NOT NULL)"
            )
            try database.execute(
                "CREATE TABLE points (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, body BLOB NOT NULL)"
            )
            try database.execute("CREATE INDEX points_session ON points (session_id)")
            try database.execute("PRAGMA user_version = \(formatVersion)")
        }
    }

    /// 保存の形を変えるときは、番号を上げて、ここで前の形から移す
    func checkFormat(_ formatVersion: Int64) throws {
        let version = try database.query("PRAGMA user_version") { $0.integer(0) }.first
        guard version == formatVersion else { throw TrackStoreError.unreadable }
    }

    func cipher(of id: Int64) throws -> RecordCipher {
        if let cipher = ciphers[id] { return cipher }
        let cipher = RecordCipher(key: try parentCipher.open(wrappedKey(of: id), for: Place.key(id)))
        ciphers[id] = cipher
        return cipher
    }

    func openPoints(of id: Int64, _ bodies: [Data]) throws -> [TrackPoint] {
        let cipher = try cipher(of: id)
        return try bodies.map { try cipher.open(TrackPoint.self, from: $0, for: Place.point(of: id)) }
    }

    func inTransaction<Result>(_ work: () throws -> Result) throws -> Result {
        try database.execute("BEGIN IMMEDIATE")
        do {
            let result = try work()
            try database.execute("COMMIT")
            return result
        } catch {
            try? database.execute("ROLLBACK")
            throw error
        }
    }
}
