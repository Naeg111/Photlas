package com.photlas.backend.service;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Spec#162: 料金のかかる操作を、1人あたり直近24時間で何回行ったかを数えるサービス。
 *
 * <p>1分あたりの {@code RateLimitFilter} は、最後のアクセスから10分でカウントが消えるため、1日単位では使えない。
 * 本番のバックエンドは1台なので、メモリに持てば全体の回数になる。再起動でリセットされるが、
 * 費用の歯止めとしては許容する。</p>
 *
 * <p>メールアドレスを変えても回数が消えないよう、ユーザーは ID で見分ける。</p>
 */
@Service
public class DailyQuotaService {

    private final Clock clock;

    /** 受け付けた呼び出しの時刻（古い順）。リストは書き換えず、毎回新しいものに置き換える。 */
    private final Cache<CounterKey, List<Instant>> callsByKey;

    public DailyQuotaService(Clock clock) {
        this.clock = clock;
        this.callsByKey = Caffeine.newBuilder()
                .expireAfterWrite(QuotaUsage.WINDOW)
                .ticker(() -> TimeUnit.MILLISECONDS.toNanos(clock.millis()))
                .build();
    }

    /**
     * 上限に達していなければ、1回分を数える。
     * 同時に呼ばれても上限を超えないよう、「確かめる」と「数える」をユーザーごとにまとめて行う。
     *
     * @param type   操作の種類
     * @param userId ユーザー ID
     * @param limit  直近24時間の上限
     * @return 受け付けたら true。上限に達していれば false（この呼び出しは数えない）
     */
    public boolean tryConsume(DailyQuotaType type, Long userId, int limit) {
        AtomicBoolean isAccepted = new AtomicBoolean();
        callsByKey.asMap().compute(new CounterKey(type, userId), (key, calls) -> {
            Instant now = clock.instant();
            List<Instant> recentCalls = findRecentCalls(calls, now);
            isAccepted.set(recentCalls.size() < limit);
            if (isAccepted.get()) {
                recentCalls.add(now);
            }
            return recentCalls;
        });
        return isAccepted.get();
    }

    /**
     * 直近24時間に使った回数と、次に枠が戻るまでの秒数を返す。
     *
     * @param type   操作の種類
     * @param userId ユーザー ID
     */
    public QuotaUsage getUsage(DailyQuotaType type, Long userId) {
        Instant now = clock.instant();
        List<Instant> recentCalls = findRecentCalls(callsByKey.getIfPresent(new CounterKey(type, userId)), now);
        if (recentCalls.isEmpty()) {
            return QuotaUsage.NONE;
        }
        return QuotaUsage.of(recentCalls.size(), Duration.between(recentCalls.get(0), now));
    }

    /**
     * いちばん新しい1回を、数えなかったことにする。記録がなければ何もしない。
     *
     * @param type   操作の種類
     * @param userId ユーザー ID
     */
    public void cancelLatest(DailyQuotaType type, Long userId) {
        callsByKey.asMap().computeIfPresent(new CounterKey(type, userId),
                (key, calls) -> calls.size() <= 1 ? null : List.copyOf(calls.subList(0, calls.size() - 1)));
    }

    /** テスト用: 記録を持っているユーザーと種類の組の数。 */
    long countTrackedUsers() {
        callsByKey.cleanUp();
        return callsByKey.estimatedSize();
    }

    private static List<Instant> findRecentCalls(List<Instant> calls, Instant now) {
        List<Instant> recentCalls = new ArrayList<>();
        if (calls == null) {
            return recentCalls;
        }
        Instant windowStart = now.minus(QuotaUsage.WINDOW);
        for (Instant call : calls) {
            if (call.isAfter(windowStart)) {
                recentCalls.add(call);
            }
        }
        return recentCalls;
    }

    private record CounterKey(DailyQuotaType type, Long userId) {
    }
}
