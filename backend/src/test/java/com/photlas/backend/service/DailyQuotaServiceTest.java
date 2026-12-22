package com.photlas.backend.service;

import com.photlas.backend.support.MutableClock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/** Spec#162 - 直近24時間の回数を数える {@link DailyQuotaService} のテスト */
class DailyQuotaServiceTest {

    private static final Long USER_ID = 1L;
    private static final Long OTHER_USER_ID = 2L;
    private static final int LIMIT = 150;

    private MutableClock clock;
    private DailyQuotaService service;

    @BeforeEach
    void setUp() {
        clock = new MutableClock(Instant.parse("2026-12-21T00:00:00Z"));
        service = new DailyQuotaService(clock);
    }

    private boolean consume(DailyQuotaType type, Long userId) {
        return service.tryConsume(type, userId, LIMIT);
    }

    private void consumeTimes(int times) {
        for (int i = 0; i < times; i++) {
            assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isTrue();
        }
    }

    @Test
    @DisplayName("Spec#162 - 150回目までは通り、151回目は断る。断った呼び出しは数えない")
    void testTryConsume_RefusesAfterLimit() {
        consumeTimes(LIMIT);

        assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isFalse();
        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID).used()).isEqualTo(LIMIT);
    }

    @Test
    @DisplayName("Spec#162 - 10分あけても回数はリセットされない")
    void testTryConsume_NotResetAfterTenMinutes() {
        consumeTimes(LIMIT);
        clock.advance(Duration.ofMinutes(11));

        assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isFalse();
    }

    @Test
    @DisplayName("Spec#162 - ちょうど24時間たった呼び出しは数えない")
    void testTryConsume_ForgetsCallsAfterOneDay() {
        consumeTimes(1);
        clock.advance(Duration.ofHours(1));
        consumeTimes(LIMIT - 1);

        clock.advance(Duration.ofHours(23).minusSeconds(1));
        assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isFalse();

        clock.advance(Duration.ofSeconds(1));
        assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isTrue();
        assertThat(consume(DailyQuotaType.ANALYZE, USER_ID)).isFalse();
    }

    @Test
    @DisplayName("Spec#162 - 次の枠が空くまでの秒数は、いちばん古い呼び出し＋24時間−今")
    void testGetUsage_SecondsUntilNextSlot() {
        consumeTimes(1);
        clock.advance(Duration.ofHours(1));
        consumeTimes(1);

        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID).secondsUntilNextSlot())
                .isEqualTo(Duration.ofHours(23).toSeconds());
    }

    @Test
    @DisplayName("Spec#162 - 次の枠が空くまでの秒数は切り上げ、1より小さくならない")
    void testGetUsage_SecondsAreRoundedUp() {
        consumeTimes(1);
        clock.advance(Duration.ofHours(24).minusMillis(1500));
        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID).secondsUntilNextSlot()).isEqualTo(2);

        clock.advance(Duration.ofMillis(1499));
        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID).secondsUntilNextSlot()).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - 回数はユーザーごと・種類ごとに別々に数える")
    void testTryConsume_CountsSeparately() {
        consumeTimes(LIMIT);

        assertThat(consume(DailyQuotaType.ANALYZE, OTHER_USER_ID)).isTrue();
        assertThat(consume(DailyQuotaType.UPLOAD_URL, USER_ID)).isTrue();
    }

    @Test
    @DisplayName("Spec#162 - 同時に呼んでも上限を超えない")
    void testTryConsume_IsAtomic() throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(16);
        try {
            List<Callable<Boolean>> calls = IntStream.range(0, LIMIT * 4)
                    .<Callable<Boolean>>mapToObj(i -> () -> consume(DailyQuotaType.ANALYZE, USER_ID))
                    .toList();
            int accepted = 0;
            for (Future<Boolean> result : executor.invokeAll(calls)) {
                accepted += result.get() ? 1 : 0;
            }
            assertThat(accepted).isEqualTo(LIMIT);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("Spec#162 - 24時間呼び出しがないユーザーの記録は消え、0から数える")
    void testCleanUp_RemovesIdleUsers() {
        consumeTimes(LIMIT);
        clock.advance(Duration.ofHours(24));

        assertThat(service.countTrackedUsers()).isZero();
        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID).used()).isZero();
    }

    @Test
    @DisplayName("Spec#162 - いちばん新しい1回だけを、数えなかったことにできる")
    void testCancelLatest_RemovesOnlyNewestCall() {
        consumeTimes(1);
        clock.advance(Duration.ofHours(1));
        consumeTimes(1);

        service.cancelLatest(DailyQuotaType.ANALYZE, USER_ID);

        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID))
                .isEqualTo(new QuotaUsage(1, Duration.ofHours(23).toSeconds()));
        service.cancelLatest(DailyQuotaType.ANALYZE, USER_ID);
        service.cancelLatest(DailyQuotaType.ANALYZE, USER_ID);
        assertThat(service.getUsage(DailyQuotaType.ANALYZE, USER_ID)).isEqualTo(QuotaUsage.NONE);
    }
}
