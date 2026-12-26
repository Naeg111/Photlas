package jp.photlas.recording.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.util.concurrent.locks.ReentrantLock
import javax.crypto.SecretKey
import jp.photlas.recording.core.TrackStoreException.Reason
import jp.photlas.recording.core.matching.CameraRecord
import jp.photlas.recording.core.matching.StoredCameraRecord
import kotlin.concurrent.withLock

/** 記録を読み書きできなかったこと。中身が混ざらないよう、理由だけを残す */
class TrackStoreException(val reason: Reason) : Exception(reason.name) {
    enum class Reason {
        /** 鍵がない・ファイルが壊れたなどで、もう読めない。消して作り直すしかない */
        UNREADABLE,

        /** 今だけ読めない。あとで読めるので、消さない */
        UNAVAILABLE,

        /** 空き容量がないなどで、保存できない */
        CANNOT_SAVE,

        /** 消された記録を指している */
        SESSION_NOT_FOUND,
    }
}

/**
 * 位置の記録の保管場所。端末の中だけに、暗号化して保存する。
 *
 * - 記録1回ごと（カメラの記録は1件ごと）に別の鍵を作り、親の鍵で包んで保存する。消すときは、その鍵も消す
 * - ログアウトの処理は別のスレッドから呼ぶので、ロックで順番を守る
 *
 * @param folder 記録だけを入れるフォルダ。なければ作る。バックアップされない場所を渡す
 */
class TrackStore(
    private val folder: File,
    private val parentKey: ParentKeyVault,
    private val openDatabase: (File) -> RecordDatabase,
) {
    private val recordsFile = File(folder, "records.sqlite")
    private val explainedMark = File(folder, "explained")
    private val lock = ReentrantLock()
    private var opened: OpenedRecords? = null

    // 記録

    internal fun sessions(): List<StoredTrack> = guarded { if (hasRecords) openRecords().sessions() else emptyList() }

    internal fun createSession(info: SessionInfo): Long = guarded { openRecords().createSession(info) }

    internal fun update(info: SessionInfo, id: Long) = withRecords { it.update(info, id) }

    internal fun append(point: TrackPoint, id: Long) = withRecords { it.append(point, id) }

    /** 照合（Spec#165）で使う。画面側には渡さない */
    internal fun points(id: Long): List<TrackPoint> = withRecords { it.points(id) }

    internal fun lastPoint(id: Long): TrackPoint? = withRecords { it.lastPoint(id) }

    internal fun wrappedKey(id: Long): ByteArray = withRecords { it.wrappedKey(id) }

    internal fun delete(id: Long) = withRecords { it.delete(id) }

    // カメラの記録（Spec#165）

    /** 古い順に返す */
    internal fun cameraRecords(): List<StoredCameraRecord> =
        guarded { if (hasRecords) openRecords().cameraRecords() else emptyList() }

    /** [replacing] の番号の記録を消して、新しく保存する */
    internal fun save(record: CameraRecord, replacing: List<Long>): Long =
        guarded { openRecords().save(record, replacing) }

    internal fun deleteCameraRecords(usedBefore: Instant) = guarded {
        if (!hasRecords) return@guarded
        val records = openRecords()
        val ids = records.cameraRecords().filter { it.record.usedAt < usedBefore }.map { it.id }
        if (ids.isNotEmpty()) records.deleteCameraRecords(ids)
    }

    internal fun wrappedCameraKey(id: Long): ByteArray = withRecords { it.wrappedCameraKey(id) }

    // 開く・閉じる

    internal val hasRecords: Boolean get() = recordsFile.exists()

    internal fun close() = lock.withLock { closeRecords() }

    // まとめて消す

    /** カメラの記録も含むすべての記録を、ファイルと親の鍵ごと消す。説明画面の印は残す */
    internal fun eraseRecords() = guarded { removeRecords() }

    /** ログインが終わるときに、記録と説明画面の印をすべて消す */
    fun eraseEverything() = guarded {
        // 片方が消せなくても、もう片方は消す
        try {
            removeRecords()
        } finally {
            Files.deleteIfExists(explainedMark.toPath())
        }
    }

    /** ログインしていないのに残っていてはいけないものがあるか */
    internal val hasLeftovers: Boolean get() = hasRecords || isExplained || hasParentKey()

    // 説明画面の印

    /** 記録を始める前の説明画面を出したか */
    internal val isExplained: Boolean get() = explainedMark.exists()

    internal fun markExplained() = guarded {
        Files.createDirectories(folder.toPath())
        explainedMark.writeBytes(ByteArray(0))
    }

    // 内部の処理

    private fun <T> withRecords(work: (OpenedRecords) -> T): T = guarded {
        if (!hasRecords) throw TrackStoreException(Reason.SESSION_NOT_FOUND)
        work(openRecords())
    }

    /** 順番を守って実行し、いろいろな例外を [TrackStoreException] にそろえる */
    private fun <T> guarded(work: () -> T): T = lock.withLock {
        try {
            work()
        } catch (exception: RecordDatabaseException) {
            throw TrackStoreException(if (exception.isCorruption) Reason.UNREADABLE else Reason.CANNOT_SAVE)
        } catch (_: IOException) {
            throw TrackStoreException(Reason.CANNOT_SAVE)
        }
    }

    /** 記録のファイルがなければ作る。読むだけのときは、先にファイルがあるかを確かめる */
    private fun openRecords(): OpenedRecords {
        opened?.let { return it }
        Files.createDirectories(folder.toPath())
        val isNew = !hasRecords
        val key = if (isNew) useParentKey { create() } else loadParentKey()
        val database = openDatabase(recordsFile)
        return try {
            OpenedRecords(database, key, isNew).also { opened = it }
        } catch (exception: Exception) {
            database.close()
            throw exception
        }
    }

    private fun loadParentKey(): SecretKey =
        useParentKey { load() } ?: throw TrackStoreException(Reason.UNREADABLE)

    private fun hasParentKey(): Boolean = try {
        useParentKey { load() } != null
    } catch (_: TrackStoreException) {
        false
    }

    /** 端末の鍵の仕組みは、端末によっていろいろな例外を投げるので、まとめて「今だけ使えない」とみなす */
    private fun <T> useParentKey(work: ParentKeyVault.() -> T): T = try {
        parentKey.work()
    } catch (_: Exception) {
        throw TrackStoreException(Reason.UNAVAILABLE)
    }

    private fun closeRecords() {
        opened?.close()
        opened = null
    }

    private fun removeRecords() {
        closeRecords()
        // 先に鍵を消す。ファイルを消せなくても、もう読めない。鍵を消せなくても、ファイルは消す
        try {
            useParentKey { delete() }
        } finally {
            // 控えのファイルを先に消す。本体が残っているうちは「記録がある」と分かり、次の機会に消し直せる
            for (suffix in listOf("-journal", "-wal", "-shm", "")) {
                Files.deleteIfExists(File(recordsFile.path + suffix).toPath())
            }
        }
    }
}
