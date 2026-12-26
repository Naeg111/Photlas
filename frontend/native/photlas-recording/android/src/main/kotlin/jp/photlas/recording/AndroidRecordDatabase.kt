package jp.photlas.recording

import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDatabaseCorruptException
import android.database.sqlite.SQLiteException
import java.io.File
import jp.photlas.recording.core.RecordDatabase
import jp.photlas.recording.core.RecordDatabaseException

/** Android に入っている SQLite で、記録のファイルを読み書きする */
internal class AndroidRecordDatabase(file: File) : RecordDatabase {
    private val database: SQLiteDatabase = guarded {
        val parameters = SQLiteDatabase.OpenParams.Builder()
            .addOpenFlags(SQLiteDatabase.CREATE_IF_NECESSARY)
            // 何も指定しないと、壊れていたときに OS がファイルを消す。消したことを利用者に知らせられるよう、消すのは TrackStore に任せる
            .setErrorHandler { }
            .build()
        SQLiteDatabase.openDatabase(file, parameters)
    }

    override fun execute(sql: String, vararg values: Any) = guarded { database.execSQL(sql, values) }

    override fun <T> query(sql: String, vararg ids: Long, read: (RecordDatabase.Row) -> T): List<T> = guarded {
        database.rawQuery(sql, ids.map(Long::toString).toTypedArray()).use { cursor ->
            val row = CursorRow(cursor)
            buildList { while (cursor.moveToNext()) add(read(row)) }
        }
    }

    override fun <T> inTransaction(work: () -> T): T = guarded {
        database.beginTransaction()
        try {
            work().also { database.setTransactionSuccessful() }
        } finally {
            database.endTransaction()
        }
    }

    override fun close() = database.close()

    private inline fun <T> guarded(work: () -> T): T = try {
        work()
    } catch (exception: SQLiteException) {
        throw RecordDatabaseException(isCorruption = exception is SQLiteDatabaseCorruptException, exception)
    }

    private class CursorRow(private val cursor: Cursor) : RecordDatabase.Row {
        override fun long(column: Int): Long = cursor.getLong(column)

        override fun bytes(column: Int): ByteArray = cursor.getBlob(column)
    }
}
