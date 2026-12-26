package jp.photlas.recording.core

import java.io.Closeable

/**
 * 記録を入れる SQLite。同時に使わないこと（[TrackStore] が順番を守る）。
 *
 * Android の SQLite は Mac の上では動かないので、開く処理を外から受け取り、テストでは別の部品で動かす。
 * 使えなかったときは、[RecordDatabaseException] を投げる。
 */
interface RecordDatabase : Closeable {
    /** 答えのない命令を実行する。[values] は Long か ByteArray */
    fun execute(sql: String, vararg values: Any)

    /** [ids] は、番号で絞り込むときの値 */
    fun <T> query(sql: String, vararg ids: Long, read: (Row) -> T): List<T>

    /** [work] が例外を投げたら、途中までの変更を取り消す */
    fun <T> inTransaction(work: () -> T): T

    /** 1行分の結果。`query` の中だけで使う */
    interface Row {
        fun long(column: Int): Long

        fun bytes(column: Int): ByteArray
    }
}

/** @property isCorruption ファイルが壊れていて、もう読めないか */
class RecordDatabaseException(val isCorruption: Boolean, cause: Throwable) : Exception(cause)
