package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.service.DailyQuotaService;
import com.photlas.backend.service.DailyQuotaType;
import com.photlas.backend.support.PhotoPostTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.lessThanOrEqualTo;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - 残り枚数 API（GET /api/v1/users/me/post-quota）のテスト */
@Transactional
class PostQuotaControllerTest extends PhotoPostTestBase {

    private static final String ENDPOINT = "/api/v1/users/me/post-quota";
    private static final int ONE_HOUR = 3600;
    private static final int ONE_DAY = 24 * ONE_HOUR;

    @Autowired
    private DailyQuotaService dailyQuotaService;

    private User user;
    private Spot spot;

    @BeforeEach
    void setUp() {
        user = createUser("postquota", CodeConstants.ROLE_USER);
        spot = createSpot(user);
    }

    private ResultActions getQuota() throws Exception {
        return mockMvc.perform(get(ENDPOINT).header("Authorization", bearer(user)));
    }

    private void use(DailyQuotaType type, int times) {
        for (int i = 0; i < times; i++) {
            dailyQuotaService.tryConsume(type, user.getId(), 150);
        }
    }

    @Test
    @DisplayName("Spec#162 - 投稿・解析・アップロード URL の上限と使った数と残りを返す")
    void testGetPostQuota_ReturnsUsage() throws Exception {
        savePhotos(user, spot, 3, CodeConstants.MODERATION_STATUS_PUBLISHED);
        use(DailyQuotaType.ANALYZE, 4);
        use(DailyQuotaType.UPLOAD_URL, 5);

        getQuota().andExpect(status().isOk())
                .andExpect(jsonPath("$.postLimit").value(100))
                .andExpect(jsonPath("$.postsUsed").value(3))
                .andExpect(jsonPath("$.postsRemaining").value(97))
                .andExpect(jsonPath("$.analyzeLimit").value(150))
                .andExpect(jsonPath("$.analyzesUsed").value(4))
                .andExpect(jsonPath("$.analyzesRemaining").value(146))
                .andExpect(jsonPath("$.uploadUrlLimit").value(150))
                .andExpect(jsonPath("$.uploadUrlsUsed").value(5))
                .andExpect(jsonPath("$.uploadUrlsRemaining").value(145))
                .andExpect(jsonPath("$.retryAfterSeconds").value(nullValue()));
    }

    @Test
    @DisplayName("Spec#162 - アップロード URL の残りだけが0でも、待ち時間を返す")
    void testGetPostQuota_OnlyUploadUrlIsZero_ReturnsWait() throws Exception {
        use(DailyQuotaType.UPLOAD_URL, 150);

        getQuota().andExpect(jsonPath("$.uploadUrlsRemaining").value(0))
                .andExpect(jsonPath("$.retryAfterSeconds").value(
                        allOf(greaterThan(ONE_DAY - 60), lessThanOrEqualTo(ONE_DAY))));
    }

    @Test
    @DisplayName("Spec#162 - 2つ以上の上限が0のとき、いちばん長い待ち時間を返す")
    void testGetPostQuota_SeveralAreZero_ReturnsLongestWait() throws Exception {
        savePhotos(user, spot, 99, CodeConstants.MODERATION_STATUS_PUBLISHED);
        Photo oldest = savePhoto(user, spot, newKey(user), CodeConstants.MODERATION_STATUS_PUBLISHED);
        setPostedAt(oldest, LocalDateTime.now().minusHours(23));

        getQuota().andExpect(jsonPath("$.postsRemaining").value(0))
                .andExpect(jsonPath("$.retryAfterSeconds").value(
                        allOf(greaterThan(ONE_HOUR - 60), lessThanOrEqualTo(ONE_HOUR))));

        use(DailyQuotaType.ANALYZE, 150);
        getQuota().andExpect(jsonPath("$.retryAfterSeconds").value(greaterThan(ONE_DAY - 60)));
    }

    @Test
    @DisplayName("Spec#162 - 停止中のアカウントは 403（ACCOUNT_SUSPENDED）")
    void testGetPostQuota_Suspended_ReturnsForbidden() throws Exception {
        suspendUntil(user, LocalDateTime.now().plusDays(1));

        getQuota().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_SUSPENDED));
    }

    @Test
    @DisplayName("Spec#162 - 未ログインは 401")
    void testGetPostQuota_Unauthenticated_ReturnsUnauthorized() throws Exception {
        mockMvc.perform(get(ENDPOINT)).andExpect(status().isUnauthorized());
    }
}
