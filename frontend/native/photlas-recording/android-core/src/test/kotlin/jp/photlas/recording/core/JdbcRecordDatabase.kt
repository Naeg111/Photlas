package jp.photlas.recording.core

import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import java.sql.PreparedStatement
import java.sql.ResultSet
import java.sql.SQLException
import org.sqlite.SQLiteErrorCode

/** Android の SQLite の代わり。同じ SQLite を、Mac の上で動かす */
class JdbcRecordDatabase(file: File) : RecordDatabase {
    private val connection: Connection = DriverManager.getConnection("jdbc:sqlite:${file.path}")

    init {
        // ほかの書き込みを待たずに、すぐ失敗させる
        execute("PRAGMA busy_timeout = 0")
    }

    override fun execute(sql: String, vararg values: Any) = perform {
        prepare(sql, values).use { it.execute() }
        Unit
    }

    override fun <T> query(sql: String, vararg ids: Long, read: (RecordDatabase.Row) -> T): List<T> = perform {
        prepare(sql, ids.toTypedArray()).use { statement ->
            val result = statement.executeQuery()
            buildList { while (result.next()) add(read(JdbcRow(result))) }
        }
    }

    override fun <T> inTransaction(work: () -> T): T {
        execute("BEGIN IMMEDIATE")
        return try {
            work().also { execute("COMMIT") }
        } catch (exception: Exception) {
            execute("ROLLBACK")
            throw exception
        }
    }

    override fun close() = connection.close()

    private fun prepare(sql: String, values: Array<out Any>): PreparedStatement =
        connection.prepareStatement(sql).apply {
            values.forEachIndexed { index, value -> setObject(index + 1, value) }
        }

    private fun <T> perform(work: () -> T): T = try {
        work()
    } catch (exception: SQLException) {
        val corruptions = setOf(SQLiteErrorCode.SQLITE_CORRUPT.code, SQLiteErrorCode.SQLITE_NOTADB.code)
        throw RecordDatabaseException(isCorruption = exception.errorCode in corruptions, exception)
    }

    private class JdbcRow(private val result: ResultSet) : RecordDatabase.Row {
        override fun long(column: Int): Long = result.getLong(column + 1)
        override fun bytes(column: Int): ByteArray = result.getBytes(column + 1)
    }
}
