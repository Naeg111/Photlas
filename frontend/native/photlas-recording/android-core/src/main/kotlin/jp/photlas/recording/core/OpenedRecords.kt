package jp.photlas.recording.core

import java.io.Closeable
import javax.crypto.SecretKey
import jp.photlas.recording.core.TrackStoreException.Reason

/** 開いている記録のファイル。[TrackStore] のロックの中だけで使う */
internal class OpenedRecords(private val database: RecordDatabase, parentKey: SecretKey, isNew: Boolean) : Closeable {
    private val parentCipher = RecordCipher(parentKey)

    /** 点を保存するたびに鍵を包みから取り出さなくて済むよう、覚えておく */
    private val ciphers = mutableMapOf<Long, RecordCipher>()

    init {
        // 消した中身を上書きし、復元できないようにする
        configure("PRAGMA secure_delete = ON")
        // 点ごとに保存するので、書き込みが軽い方式にする。アプリが急に終了しても、保存した点は残る
        configure("PRAGMA journal_mode = WAL")
        database.execute("PRAGMA synchronous = NORMAL")
        if (isNew) makeTables() else checkFormat()
    }

    fun sessions(): List<StoredTrack> {
        val rows = database.query(
            "SELECT id, body, (SELECT COUNT(*) FROM points WHERE session_id = sessions.id) FROM sessions ORDER BY id",
        ) { Triple(it.long(0), it.bytes(1), it.long(2).toInt()) }
        return rows.map { (id, body, pointCount) ->
            StoredTrack(id, cipherOf(id).openValue(body, SessionInfo.serializer(), Place.session(id)), pointCount)
        }
    }

    fun createSession(info: SessionInfo): Long {
        val key = RecordCipher.makeKey()
        val cipher = RecordCipher(key)
        val id = database.inTransaction {
            // 暗号文に番号を結び付けるので、先に番号を決める
            database.execute("INSERT INTO sessions (wrapped_key, body) VALUES (x'', x'')")
            val id = database.query("SELECT last_insert_rowid()") { it.long(0) }.single()
            val wrappedKey = parentCipher.seal(key.encoded, Place.key(id))
            val body = cipher.sealValue(info, SessionInfo.serializer(), Place.session(id))
            database.execute("UPDATE sessions SET wrapped_key = ?, body = ? WHERE id = ?", wrappedKey, body, id)
            id
        }
        ciphers[id] = cipher
        return id
    }

    fun update(info: SessionInfo, id: Long) {
        val body = cipherOf(id).sealValue(info, SessionInfo.serializer(), Place.session(id))
        database.execute("UPDATE sessions SET body = ? WHERE id = ?", body, id)
    }

    fun append(point: TrackPoint, id: Long) {
        val body = cipherOf(id).sealValue(point, TrackPoint.serializer(), Place.point(id))
        database.execute("INSERT INTO points (session_id, body) VALUES (?, ?)", id, body)
    }

    fun points(id: Long): List<TrackPoint> = readPoints("SELECT body FROM points WHERE session_id = ? ORDER BY id", id)

    fun lastPoint(id: Long): TrackPoint? =
        readPoints("SELECT body FROM points WHERE session_id = ? ORDER BY id DESC LIMIT 1", id).firstOrNull()

    fun wrappedKey(id: Long): ByteArray =
        database.query("SELECT wrapped_key FROM sessions WHERE id = ?", id) { it.bytes(0) }.firstOrNull()
            ?: throw TrackStoreException(Reason.SESSION_NOT_FOUND)

    fun delete(id: Long) {
        ciphers.remove(id)
        database.inTransaction {
            database.execute("DELETE FROM points WHERE session_id = ?", id)
            database.execute("DELETE FROM sessions WHERE id = ?", id)
        }
        // 控えのファイル（-wal）に残っている、消す前の中身もなくす
        configure("PRAGMA wal_checkpoint(TRUNCATE)")
    }

    override fun close() = database.close()

    /** 答えが返ってくる種類の設定。答えは使わない */
    private fun configure(sql: String) {
        database.query(sql) {}
    }

    private fun makeTables() = database.inTransaction {
        // AUTOINCREMENT にして、消した記録の番号を使い回さない
        database.execute(
            "CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, wrapped_key BLOB NOT NULL, body BLOB NOT NULL)",
        )
        database.execute(
            "CREATE TABLE points (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, body BLOB NOT NULL)",
        )
        database.execute("CREATE INDEX points_session ON points (session_id)")
        database.execute("PRAGMA user_version = $FORMAT_VERSION")
    }

    /** 保存の形を変えるときは、番号を上げて、ここで前の形から移す */
    private fun checkFormat() {
        val version = database.query("PRAGMA user_version") { it.long(0) }.single()
        if (version != FORMAT_VERSION) throw TrackStoreException(Reason.UNREADABLE)
    }

    private fun cipherOf(id: Long): RecordCipher =
        ciphers.getOrPut(id) { RecordCipher.of(parentCipher.open(wrappedKey(id), Place.key(id))) }

    private fun readPoints(sql: String, id: Long): List<TrackPoint> {
        val cipher = cipherOf(id)
        return database.query(sql, id) { it.bytes(0) }
            .map { cipher.openValue(it, TrackPoint.serializer(), Place.point(id)) }
    }

    /** 暗号文がどこの中身かを表す名前。保存した記録を読めなくなるので、変えない */
    private object Place {
        fun key(id: Long) = "key:$id"
        fun session(id: Long) = "session:$id"
        fun point(id: Long) = "point:$id"
    }

    private companion object {
        const val FORMAT_VERSION = 1L
    }
}
