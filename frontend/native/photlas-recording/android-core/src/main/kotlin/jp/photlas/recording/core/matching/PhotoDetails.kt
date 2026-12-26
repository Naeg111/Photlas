package jp.photlas.recording.core.matching

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * カメラの見分け方。写真に書かれていない項目は空にし、どれもない写真は「不明なカメラ」1台にまとまる。
 * 項目の名前は、保存した記録を読めなくなるので変えない。
 */
@Serializable
@ConsistentCopyVisibility
data class CameraId private constructor(
    internal val make: String,
    internal val model: String,
    internal val serialNumber: String,
) {
    internal val sortKey: String get() = listOf(make, model, serialNumber).joinToString("\n")

    companion object {
        fun of(make: String?, model: String?, serialNumber: String?) =
            CameraId(trim(make), trim(model), trim(serialNumber))

        /** 決まった長さの欄を空白や NUL で埋めるカメラがある */
        private fun trim(text: String?): String = text.orEmpty().trim { it.isWhitespace() || it.isISOControl() }
    }
}

/**
 * 照合に使う、写真に書かれた情報。
 *
 * @property takenAt 読めなければ null
 * @property offset 時差の記録（OffsetTimeOriginal）。書かないカメラも多い
 */
data class PhotoDetails(val camera: CameraId, val takenAt: CameraTime?, val offset: UtcOffset?)

/**
 * 時刻合わせ用の QR コードを写した写真から読み取ったこと。
 *
 * @property qrTime QR コードを出し始めた時刻
 */
data class TimeQrReading(val camera: CameraId, val takenAt: CameraTime, val qrTime: Instant)
