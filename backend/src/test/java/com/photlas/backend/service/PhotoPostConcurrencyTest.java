package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.support.PhotoPostTestBase;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * Spec#162 - 同時に投稿したときの厳密さのテスト。
 * 2件の投稿を別々に確定させるため {@code @Transactional} を付けず、作ったデータはあとで片付ける。
 */
class PhotoPostConcurrencyTest extends PhotoPostTestBase {

    @Autowired
    private UserLockService userLockService;
    @Autowired
    private TransactionTemplate transactionTemplate;

    private User user;
    private Spot spot;

    @BeforeEach
    void setUp() {
        mockS3();
        createCategory();
        user = createUser("concurrent", CodeConstants.ROLE_USER);
        spot = createSpot(user);
    }

    @AfterEach
    void cleanUp() {
        jdbcTemplate.update("DELETE FROM photo_categories WHERE photo_id IN"
                + " (SELECT photo_id FROM photos WHERE user_id = ?)", user.getId());
        jdbcTemplate.update("DELETE FROM photos WHERE user_id = ?", user.getId());
        jdbcTemplate.update("DELETE FROM spots WHERE created_by_user_id = ?", user.getId());
        jdbcTemplate.update("DELETE FROM users WHERE id = ?", user.getId());
        jdbcTemplate.update("DELETE FROM categories WHERE category_id = ?", CodeConstants.CATEGORY_NATURE);
    }

    /** 2つのキーで同時に投稿し、返ってきたステータスコードを小さい順に返す。 */
    private List<Integer> postAtTheSameTime(String firstKey, String secondKey) throws Exception {
        // 2件とも S3 の確認まで進むのを待ってから、ロックの取り合いを始めさせる
        CyclicBarrier bothReachedS3 = new CyclicBarrier(2);
        when(s3Service.existsInS3(anyString())).thenAnswer(invocation -> {
            bothReachedS3.await();
            return true;
        });
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            List<Callable<Integer>> posts = List.of(
                    () -> postPhoto(user, postRequest(firstKey)).andReturn().getResponse().getStatus(),
                    () -> postPhoto(user, postRequest(secondKey)).andReturn().getResponse().getStatus());
            List<Integer> statuses = new ArrayList<>();
            for (Future<Integer> result : executor.invokeAll(posts)) {
                statuses.add(result.get());
            }
            return statuses.stream().sorted().toList();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("Spec#162 - 99枚の状態で2件を同時に投稿すると、1件だけ成功する")
    void testCreatePhoto_TwoAtOnce_OnlyOneSucceeds() throws Exception {
        savePhotos(user, spot, 99, CodeConstants.MODERATION_STATUS_PUBLISHED);

        assertThat(postAtTheSameTime(newKey(user), newKey(user))).containsExactly(201, 429);
    }

    @Test
    @DisplayName("Spec#162 - 同じキーを同時に2回送ると、1つは成功、もう1つは 409（500 にならない）")
    void testCreatePhoto_SameKeyTwice_ReturnsConflict() throws Exception {
        String key = newKey(user);

        assertThat(postAtTheSameTime(key, key)).containsExactly(201, 409);
    }

    /** ユーザーの行のロックを持ったまま、別のスレッドから投稿する。 */
    private MockHttpServletResponse postWhileLocked(int maxWaitSeconds) {
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            return transactionTemplate.execute(transaction -> {
                userLockService.lockUser(user.getId());
                Future<MockHttpServletResponse> result = executor.submit(
                        () -> postPhoto(user, postRequest(newKey(user))).andReturn().getResponse());
                return assertDoesNotThrow(() -> result.get(maxWaitSeconds, TimeUnit.SECONDS));
            });
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("Spec#162 - S3 にファイルがない投稿は、ユーザーの行のロックを待たずに断る")
    void testCreatePhoto_FileMissing_DoesNotWaitForLock() {
        when(s3Service.existsInS3(anyString())).thenReturn(false);

        // ロックを取りに行く作りなら、待たされて時間切れになる
        assertThat(postWhileLocked(3).getStatus()).isEqualTo(400);
    }

    @Test
    @DisplayName("Spec#162 - ロックを待つ時間の上限を超えたら 503（TEMPORARILY_BUSY）と Retry-After を返し、保存しない")
    void testCreatePhoto_LockTimeout_ReturnsServiceUnavailable() throws Exception {
        MockHttpServletResponse response = postWhileLocked(15);

        assertThat(response.getStatus()).isEqualTo(503);
        assertThat(response.getHeader("Retry-After")).isEqualTo("5");
        assertThat(response.getContentAsString()).contains("\"code\":\"TEMPORARILY_BUSY\"");
        assertThat(photoRepository.countPostsSince(user.getId(), LocalDateTime.now().minusHours(1)).getPostCount())
                .isZero();
    }

    @Test
    @DisplayName("Spec#162 - ロックを待つ時間の上限は、そのトランザクションのあいだだけ効く")
    void testLockUser_LimitsWaitWithinTransaction() {
        String duringTransaction = transactionTemplate.execute(transaction -> {
            userLockService.lockUser(user.getId());
            return showLockTimeout();
        });

        assertThat(duringTransaction).isEqualTo("5s");
        assertThat(showLockTimeout()).isEqualTo("0");
    }

    private String showLockTimeout() {
        return jdbcTemplate.queryForObject("SHOW lock_timeout", String.class);
    }
}
