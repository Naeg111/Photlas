package jp.photlas.recording.core.matching

import java.time.Duration
import java.time.Instant
import jp.photlas.recording.core.InstantAsMillis
import jp.photlas.recording.core.TimeQrCode
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * カメラごとに覚えておくこと（Spec#165 の 3.2・3.3.1）。旅行先が分かるので、位置の記録と同じように暗号化して保存する。
 * 種類と項目の名前は、保存した記録を読めなくなるので変えない。
 */
@Serializable
internal sealed interface CameraRecord {
    val camera: CameraId
    val usedAt: Instant

    /** 確定の記録:「スマートフォンの時差が [phoneOffset] のとき、このカメラの時計は [cameraOffset] だった」 */
    @Serializable
    @SerialName("confirmed")
    data class Confirmed(
        override val camera: CameraId,
        val phoneOffset: UtcOffset,
        val cameraOffset: UtcOffset,
        @Serializable(InstantAsMillis::class) override val usedAt: Instant,
    ) : CameraRecord

    /** 時刻合わせ用の QR コードの写真から分かった、カメラの時計のずれ */
    @Serializable
    @SerialName("clockGap")
    data class ClockGap(
        override val camera: CameraId,
        val takenAt: CameraTime,
        @Serializable(InstantAsMillis::class) val qrTime: Instant,
        @Serializable(InstantAsMillis::class) override val usedAt: Instant,
    ) : CameraRecord {
        /**
         * カメラの時計が UTC からどれだけ進んでいるか。
         * QR コードは出してから30秒のあいだに撮られるので、間を取る（誤差は最大で±15秒）
         */
        val shift: Duration
            get() = Duration.between(qrTime, takenAt.toInstant(Duration.ZERO)) - TimeQrCode.INTERVAL.dividedBy(2)
    }
}

/** 保存されているカメラの記録1件。番号が大きいほど、あとに保存したもの */
internal data class StoredCameraRecord(val id: Long, val record: CameraRecord)
