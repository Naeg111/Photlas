package com.photlas.backend.service;

import java.time.Duration;

/**
 * Spec#162: 直近24時間に使った回数と、いちばん古い1回が24時間を過ぎて枠が1つ戻るまでの秒数。
 *
 * @param used                 直近24時間に使った回数
 * @param secondsUntilNextSlot 次に枠が1つ戻るまでの秒数（1以上。1回も使っていないときは0）
 */
public record QuotaUsage(int used, long secondsUntilNextSlot) {

    /** 数える対象の期間。0時にリセットする方式ではなく、直近24時間の合計で数える。 */
    public static final Duration WINDOW = Duration.ofHours(24);

    /** 1回も使っていない状態。 */
    public static final QuotaUsage NONE = new QuotaUsage(0, 0);

    /**
     * 使った回数と、いちばん古い1回からたった時間から作る。
     * 秒の端数は切り上げる（切り捨てると、待った直後の操作がまだ断られることがあるため）。
     */
    static QuotaUsage of(int used, Duration elapsedSinceOldest) {
        Duration remaining = WINDOW.minus(elapsedSinceOldest);
        long roundedUpSeconds = remaining.plusSeconds(1).minusNanos(1).toSeconds();
        return new QuotaUsage(used, Math.max(1, roundedUpSeconds));
    }
}
