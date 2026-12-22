package com.photlas.backend.service;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.photlas.backend.config.RateLimitConfig;
import com.photlas.backend.exception.RateLimitExceededException;
import io.github.bucket4j.Bucket;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.UUID;

/**
 * Spec#163: 通行証の取り直しを、端末（更新用トークンの系列）ごとに数えるレート制限。
 *
 * <p>携帯の回線では多くの人が同じ IP を共有するため、IP ではなく端末ごとに数える。
 * 端末はリクエストの本文のトークンから分かるため、フィルターではなくサービスから呼ぶ。
 * でたらめなトークンの大量送信は、{@code RateLimitFilter} の IP ごとの上限で止める。</p>
 *
 * <p>回数は {@code RateLimitFilter} と同じく、サーバーのメモリで数える。今の本番はサーバーが1台なので足りるが、
 * 台数を増やすと上限が台数分に増えるため、そのときは両方の数え方を見直すこと。</p>
 */
@Component
public class RefreshRateLimiter {

    /** 使われなくなった端末の記録を消すまでの時間。1分で回復するので、それより長ければよい */
    private static final Duration CACHE_TTL = Duration.ofMinutes(10);

    private final Cache<UUID, Bucket> buckets = Caffeine.newBuilder().expireAfterAccess(CACHE_TTL).build();

    /**
     * 1回分を数え、上限を超えていたら断る。
     *
     * @param familyId 更新用トークンの系列の ID
     * @throws RateLimitExceededException 上限を超えた場合
     */
    public void consume(UUID familyId) {
        Bucket bucket = buckets.get(familyId,
                id -> RateLimitConfig.createBucket(RateLimitConfig.getRefreshPerDeviceRateLimit()));
        if (!bucket.tryConsume(1)) {
            throw new RateLimitExceededException("通行証の取り直しが多すぎます: familyId=" + familyId);
        }
    }

    /** テスト用: 数えた回数を消す */
    public void clearCache() {
        buckets.invalidateAll();
    }
}
