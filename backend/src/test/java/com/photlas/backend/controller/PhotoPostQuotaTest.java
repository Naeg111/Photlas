package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.service.DailyQuotaService;
import com.photlas.backend.service.DailyQuotaType;
import com.photlas.backend.service.S3Service;
import com.photlas.backend.support.PhotoPostTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.LongStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - 投稿とアップロード URL の発行の上限・確かめる順番のテスト */
@Transactional
class PhotoPostQuotaTest extends PhotoPostTestBase {

    private static final int POST_LIMIT = 100;
    private static final int CALL_LIMIT = 150;

    @Autowired
    private DailyQuotaService dailyQuotaService;

    private User user;
    private Spot spot;

    @BeforeEach
    void setUp() {
        mockS3();
        createCategory();
        user = createUser("quotauser", CodeConstants.ROLE_USER);
        spot = createSpot(user);
    }

    private void useUploadUrls(User target, int times) {
        for (int i = 0; i < times; i++) {
            dailyQuotaService.tryConsume(DailyQuotaType.UPLOAD_URL, target.getId(), CALL_LIMIT);
        }
    }

    private int uploadUrlsUsed(User target) {
        return dailyQuotaService.getUsage(DailyQuotaType.UPLOAD_URL, target.getId()).used();
    }

    // ========== 投稿上限 ==========

    @Test
    @DisplayName("Spec#162 - 100枚目は投稿でき、101枚目は 429（POST_QUOTA_EXCEEDED）")
    void testCreatePhoto_RefusesAfterLimit() throws Exception {
        savePhotos(user, spot, POST_LIMIT - 1, CodeConstants.MODERATION_STATUS_PUBLISHED);

        postPhoto(user, postRequest(newKey(user))).andExpect(status().isCreated());
        postPhoto(user, postRequest(newKey(user)))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(ErrorCodes.POST_QUOTA_EXCEEDED));
    }

    @ParameterizedTest
    @ValueSource(ints = {
            CodeConstants.MODERATION_STATUS_PENDING_REVIEW,
            CodeConstants.MODERATION_STATUS_QUARANTINED,
            CodeConstants.MODERATION_STATUS_REMOVED
    })
    @DisplayName("Spec#162 - 審査中・隔離・削除済みの写真も投稿上限に数える")
    void testCreatePhoto_CountsAllStatuses(int moderationStatus) throws Exception {
        savePhotos(user, spot, POST_LIMIT, moderationStatus);

        postPhoto(user, postRequest(newKey(user))).andExpect(status().isTooManyRequests());
    }

    @Test
    @DisplayName("Spec#162 - 24時間より前の投稿は数えない。Retry-After は、いちばん古い投稿＋24時間−今")
    void testCreatePhoto_RetryAfterComesFromOldestPost() throws Exception {
        savePhotos(user, spot, POST_LIMIT - 1, CodeConstants.MODERATION_STATUS_PUBLISHED);
        Photo oldest = savePhoto(user, spot, newKey(user), CodeConstants.MODERATION_STATUS_PUBLISHED);

        setPostedAt(oldest, LocalDateTime.now().minusHours(23));
        String retryAfter = postPhoto(user, postRequest(newKey(user)))
                .andExpect(status().isTooManyRequests())
                .andReturn().getResponse().getHeader("Retry-After");
        assertThat(Long.parseLong(retryAfter)).isBetween(3500L, 3600L);

        setPostedAt(oldest, LocalDateTime.now().minusHours(24).minusSeconds(1));
        postPhoto(user, postRequest(newKey(user))).andExpect(status().isCreated());
    }

    @Test
    @DisplayName("Spec#162 - 管理者にも、投稿とアップロード URL の発行の上限がかかる")
    void testLimits_ApplyToAdmin() throws Exception {
        User admin = createUser("quotaadmin", CodeConstants.ROLE_ADMIN);
        useUploadUrls(admin, CALL_LIMIT);
        requestUploadUrl(admin, "jpg")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(ErrorCodes.UPLOAD_URL_QUOTA_EXCEEDED));

        savePhotos(admin, spot, POST_LIMIT, CodeConstants.MODERATION_STATUS_PUBLISHED);
        postPhoto(admin, postRequest(newKey(admin)))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(ErrorCodes.POST_QUOTA_EXCEEDED));
    }

    @Test
    @DisplayName("Spec#162 - 投稿上限で断ったとき、ファイルに投稿済みのタグを付けない")
    void testCreatePhoto_QuotaExceeded_DoesNotTagFile() throws Exception {
        savePhotos(user, spot, POST_LIMIT, CodeConstants.MODERATION_STATUS_PUBLISHED);

        postPhoto(user, postRequest(newKey(user))).andExpect(status().isTooManyRequests());

        verify(s3Service, never()).updateObjectTag(anyString(), anyString(), anyString());
    }

    // ========== 投稿 API の確かめる順番 ==========

    @ParameterizedTest
    @ValueSource(strings = {"uploads/%d/", "profile-images/%d/"})
    @DisplayName("Spec#162 - ほかの人のキー・プロフィール画像のキーでは投稿できない（400）")
    void testCreatePhoto_RejectsKeysOfOthers(String prefix) throws Exception {
        boolean isProfileImage = prefix.startsWith("profile-images");
        long ownerId = isProfileImage ? user.getId() : user.getId() + 1;
        String key = String.format(prefix, ownerId) + "00000000-0000-0000-0000-000000000162.jpg";

        postPhoto(user, postRequest(key)).andExpect(status().isBadRequest());

        verify(s3Service, never()).existsInS3(anyString());
        assertThat(photoRepository.count()).isZero();
    }

    @Test
    @DisplayName("Spec#162 - S3 にファイルがないと 400（UPLOAD_NOT_FOUND）")
    void testCreatePhoto_FileMissing_ReturnsUploadNotFound() throws Exception {
        when(s3Service.existsInS3(anyString())).thenReturn(false);

        postPhoto(user, postRequest(newKey(user)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.UPLOAD_NOT_FOUND));
    }

    @Test
    @DisplayName("Spec#162 - 投稿済みのキーは、上限に達していても停止中でも 409（PHOTO_ALREADY_POSTED）")
    void testCreatePhoto_AlreadyPosted_ReturnsConflictFirst() throws Exception {
        String key = newKey(user);
        Photo posted = savePhoto(user, spot, key, CodeConstants.MODERATION_STATUS_PENDING_REVIEW);
        savePhotos(user, spot, POST_LIMIT, CodeConstants.MODERATION_STATUS_PUBLISHED);
        suspendUntil(user, LocalDateTime.now().plusDays(1));

        postPhoto(user, postRequest(key))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ErrorCodes.PHOTO_ALREADY_POSTED))
                .andExpect(jsonPath("$.photoId").value(posted.getPhotoId()));
    }

    @Test
    @DisplayName("Spec#162 - 隔離でキーが quarantined/ に変わった写真を送り直しても 409")
    void testCreatePhoto_QuarantinedPhoto_ReturnsConflict() throws Exception {
        String key = newKey(user);
        Photo quarantined = savePhoto(user, spot, "quarantined/" + key, CodeConstants.MODERATION_STATUS_QUARANTINED);
        when(s3Service.existsInS3(anyString())).thenReturn(false);

        postPhoto(user, postRequest(key))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.photoId").value(quarantined.getPhotoId()));
    }

    @Test
    @DisplayName("Spec#162 - ほかのエラーの本文には photoId を入れない")
    void testErrorBody_HasNoPhotoIdForOtherErrors() throws Exception {
        when(s3Service.existsInS3(anyString())).thenReturn(false);

        postPhoto(user, postRequest(newKey(user))).andExpect(jsonPath("$.photoId").doesNotExist());
    }

    @Test
    @DisplayName("Spec#162 - サムネイルのタグも投稿済みにする。失敗しても投稿は成功する")
    void testCreatePhoto_TagsThumbnail_AndIgnoresFailure() throws Exception {
        doThrow(new RuntimeException("まだできていない"))
                .when(s3Service).updateObjectTag(eq("thumbnails/key.webp"), any(), any());

        postPhoto(user, postRequest(newKey(user))).andExpect(status().isCreated());

        verify(s3Service).updateObjectTag("thumbnails/key.webp",
                S3Service.STATUS_TAG_KEY, S3Service.STATUS_TAG_VALUE_REGISTERED);
    }

    // ========== キーワードの数 ==========

    @ParameterizedTest
    @ValueSource(strings = {"tagIds", "aiOriginatedTagIds"})
    @DisplayName("Spec#162 - 投稿のキーワードは ID で20個まで。21個は 400")
    void testCreatePhoto_RejectsTooManyTags(String field) throws Exception {
        List<Long> twentyOneIds = LongStream.rangeClosed(1, 21).boxed().toList();
        Map<String, Object> request = postRequest(newKey(user));
        request.put(field, twentyOneIds);
        postPhoto(user, request)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR));

        request.put(field, twentyOneIds.subList(0, 20));
        postPhoto(user, request).andExpect(status().isCreated());
    }

    // ========== アップロード URL の発行 ==========

    @Test
    @DisplayName("Spec#162 - アップロード URL は150回目まで発行し、151回目は 429（UPLOAD_URL_QUOTA_EXCEEDED）")
    void testUploadUrl_RefusesAfterLimit() throws Exception {
        useUploadUrls(user, CALL_LIMIT - 1);

        requestUploadUrl(user, "jpg").andExpect(status().isOk());
        requestUploadUrl(user, "jpg")
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value(ErrorCodes.UPLOAD_URL_QUOTA_EXCEEDED));
    }

    @Test
    @DisplayName("Spec#162 - 投稿が100枚に達していると、アップロード URL も発行しない。回数にも数えない")
    void testUploadUrl_PostLimitReached_ReturnsPostQuotaExceeded() throws Exception {
        savePhotos(user, spot, POST_LIMIT, CodeConstants.MODERATION_STATUS_PUBLISHED);

        requestUploadUrl(user, "jpg")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(ErrorCodes.POST_QUOTA_EXCEEDED));
        assertThat(uploadUrlsUsed(user)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 拡張子で断った呼び出しは回数に数えない")
    void testUploadUrl_InvalidExtension_IsNotCounted() throws Exception {
        requestUploadUrl(user, "gif").andExpect(status().isBadRequest());

        assertThat(uploadUrlsUsed(user)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 上限の確認を通ったあとに失敗した呼び出しも数える")
    void testUploadUrl_FailureAfterCheck_IsCounted() throws Exception {
        when(s3Service.generatePresignedUploadUrl(any(), any(), any(), any(), any(), any(), any()))
                .thenThrow(new IllegalStateException("署名に失敗"));

        requestUploadUrl(user, "jpg").andExpect(status().isInternalServerError());

        assertThat(uploadUrlsUsed(user)).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - メールアドレスを変えても回数は引き継がれる")
    void testUploadUrl_CountIsKeptAfterEmailChange() throws Exception {
        useUploadUrls(user, CALL_LIMIT);
        user.setEmail("changed@example.com");
        userRepository.saveAndFlush(user);

        requestUploadUrl(user, "jpg").andExpect(status().isTooManyRequests());
    }

    // ========== 停止中のアカウント ==========

    @Test
    @DisplayName("Spec#162 - 停止中はアップロード URL を発行しない（403）。回数にも数えない")
    void testUploadUrl_Suspended_ReturnsForbidden() throws Exception {
        User banned = createUser("banneduser", CodeConstants.ROLE_SUSPENDED);
        suspendUntil(user, LocalDateTime.now().plusDays(1));

        for (User suspended : List.of(banned, user)) {
            requestUploadUrl(suspended, "jpg")
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_SUSPENDED));
            assertThat(uploadUrlsUsed(suspended)).isZero();
        }
    }

    @Test
    @DisplayName("Spec#162 - 一時停止の期間が過ぎたアカウントは通る")
    void testUploadUrl_SuspensionExpired_Succeeds() throws Exception {
        suspendUntil(user, LocalDateTime.now().minusMinutes(1));

        requestUploadUrl(user, "jpg").andExpect(status().isOk());
    }
}
