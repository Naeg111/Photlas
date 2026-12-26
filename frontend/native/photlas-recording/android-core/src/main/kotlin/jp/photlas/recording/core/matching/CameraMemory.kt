package jp.photlas.recording.core.matching

import java.time.Instant
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.TrackStoreException

/** カメラごとに覚えておくこと（Spec#165 の 3.3.1）の読み書き。照合を1回進めるあいだだけ使う */
internal class CameraMemory(private val store: TrackStore, private val now: Instant) {
    private val records = store.cameraRecords().toMutableList()

    // 確定の記録

    /** いつものオフセット。スマートフォンの時差が [phoneOffset] のときの、このカメラの時計 */
    fun usualOffset(camera: CameraId, phoneOffset: UtcOffset): UtcOffset? =
        recordsOf<CameraRecord.Confirmed>(camera).lastOrNull { it.phoneOffset == phoneOffset }?.cameraOffset

    /** 前回のオフセット。このカメラで最後に決まったもの */
    fun lastOffset(camera: CameraId): UtcOffset? = recordsOf<CameraRecord.Confirmed>(camera).lastOrNull()?.cameraOffset

    fun confirm(camera: CameraId, phoneOffset: UtcOffset, cameraOffset: UtcOffset) =
        save(CameraRecord.Confirmed(camera, phoneOffset, cameraOffset, usedAt = now)) {
            it is CameraRecord.Confirmed && it.camera == camera && it.phoneOffset == phoneOffset
        }

    // 時刻合わせ用の QR コード

    fun clockGaps(camera: CameraId): List<CameraRecord.ClockGap> = recordsOf(camera)

    fun keep(gap: CameraRecord.ClockGap) = save(gap.copy(usedAt = now)) {
        it is CameraRecord.ClockGap && it.camera == gap.camera && it.qrTime == gap.qrTime
    }

    private inline fun <reified T : CameraRecord> recordsOf(camera: CameraId): List<T> =
        records.map { it.record }.filterIsInstance<T>().filter { it.camera == camera }

    /** 端末に保存できなくても、この回の照合には使えるように、手元には残す */
    private fun save(record: CameraRecord, isOld: (CameraRecord) -> Boolean) {
        val old = records.filter { isOld(it.record) }
        records.removeAll(old)
        val id = try {
            store.save(record, replacing = old.map { it.id })
        } catch (_: TrackStoreException) {
            UNSAVED_ID
        }
        records += StoredCameraRecord(id, record)
    }

    private companion object {
        /** 保存した記録の番号は 1 から始まる */
        const val UNSAVED_ID = 0L
    }
}
