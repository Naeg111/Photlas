package jp.photlas.recording.core

import java.time.Duration

/**
 * 記録を止める・点を保存する・記録を消すときの決まり（Spec#164 の3章）。iOS 版と合わせる。
 *
 * @property saveDistanceMeters これだけ動いたら、点を保存する。仮の値。実機で電池の減り方を測って見直す
 * @property saveInterval 動いていなくても、これだけたったら点を保存する
 * @property mockLocationGrace 偽の位置だけがこれだけ続いたら、記録を止める
 * @property retention 記録を終えてからこの時間を過ぎたら消す
 * @property maxDuration 記録を続けられる長さ
 * @property minBatteryPercent 電池の残りがこの割合以下なら、記録しない
 */
data class RecordingLimits(
    val saveDistanceMeters: Double = 10.0,
    val saveInterval: Duration = Duration.ofMinutes(1),
    val mockLocationGrace: Duration = Duration.ofMinutes(1),
    val retention: Duration = Duration.ofDays(30),
    val maxDuration: Duration = Duration.ofHours(12),
    val minBatteryPercent: Int = 20,
) {
    /** 記録を始めるのに要る空き容量。最も多い場合（1秒に1点を、最後まで保存し続ける）で見積もる */
    internal val requiredFreeBytes: Long get() = maxDuration.seconds * BYTES_PER_POINT

    private companion object {
        const val BYTES_PER_POINT = 250L
    }
}
