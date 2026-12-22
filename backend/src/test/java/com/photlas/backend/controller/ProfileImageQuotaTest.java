package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.support.ModerationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - プロフィール画像の変更の上限（3.18）と、審査の結果の当てはめ（3.17）のテスト */
class ProfileImageQuotaTest extends ModerationTestBase {

    private static final String IMAGE_ENDPOINT = "/api/v1/users/me/profile-image";
    private static final String LIMITED = "PROFILE_IMAGE_CHANGE_LIMITED";

    private ResultActions saveImage(String key) throws Exception {
        return mockMvc.perform(put(IMAGE_ENDPOINT)
                .header("Authorization", bearer(user))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("objectKey", key))));
    }

    private ResultActions requestUrl(String extension) throws Exception {
        return mockMvc.perform(post(IMAGE_ENDPOINT + "/presigned-url")
                .header("Authorization", bearer(user))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(
                        Map.of("extension", extension, "contentType", "image/jpeg"))));
    }

    private ResultActions deleteImage() throws Exception {
        return mockMvc.perform(delete(IMAGE_ENDPOINT).header("Authorization", bearer(user)));
    }

    private void saveFirstImage() throws Exception {
        saveImage(uploadProfileImage()).andExpect(status().isOk());
    }

    // ========== 保存の上限 ==========

    @Test
    @DisplayName("Spec#162 - 最初の保存は数えず、そのあとの保存は24時間で1回まで。24時間たつとまた変えられる")
    void testSave_LimitedToOncePerDay() throws Exception {
        saveFirstImage();
        saveImage(uploadProfileImage()).andExpect(status().isOk());

        saveImage(uploadProfileImage())
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(LIMITED))
                .andExpect(header().string("Retry-After", "86400"));

        clock.advance(Duration.ofHours(24));
        saveImage(uploadProfileImage()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#162 - 上限で断った保存では、画像は変わらず、S3 のタグも付かない")
    void testSave_Refused_ChangesNothing() throws Exception {
        saveFirstImage();
        String current = uploadProfileImage();
        saveImage(current);
        String refused = uploadProfileImage();

        saveImage(refused).andExpect(status().isTooManyRequests());

        assertThat(reloadUser().getProfileImageS3Key()).isEqualTo(current);
        verify(s3Service, never()).updateObjectTag(eq(refused), any(), any());
    }

    @Test
    @DisplayName("Spec#162 - 削除してから保存しても「最初の保存」にはならない。削除は数えない")
    void testSave_AfterDelete_IsNotFirst() throws Exception {
        saveFirstImage();
        deleteImage().andExpect(status().isNoContent());
        saveImage(uploadProfileImage()).andExpect(status().isOk());
        deleteImage().andExpect(status().isNoContent());

        saveImage(uploadProfileImage()).andExpect(status().isTooManyRequests());
    }

    @Test
    @DisplayName("Spec#162 - 今の画像と同じキーの保存（送り直し）は成功し、数えない")
    void testSave_SameKeyAgain_IsNotCounted() throws Exception {
        saveFirstImage();
        String key = uploadProfileImage();
        saveImage(key).andExpect(status().isOk());

        saveImage(key).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#162 - 決まった形でないキーは、自分の ID が入っていても保存できない")
    void testSave_InvalidKey_ReturnsBadRequest() throws Exception {
        saveImage("profile-images/" + user.getId() + "/free-name.jpg").andExpect(status().isBadRequest());
        saveImage("uploads/" + user.getId() + "/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg")
                .andExpect(status().isBadRequest());
    }

    // ========== URL の発行の上限 ==========

    @Test
    @DisplayName("Spec#162 - URL の発行は24時間で5回まで。拡張子の誤りは数えない")
    void testUploadUrl_LimitedToFivePerDay() throws Exception {
        requestUrl("exe").andExpect(status().isBadRequest());
        for (int i = 0; i < 5; i++) {
            requestUrl("jpg").andExpect(status().isOk());
        }

        requestUrl("jpg")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(LIMITED));
    }

    @Test
    @DisplayName("Spec#162 - 数えない保存（最初の保存）のあとは URL を発行し、数えた保存のあとは24時間断る")
    void testUploadUrl_RefusedAfterCountedSave() throws Exception {
        saveFirstImage();
        requestUrl("jpg").andExpect(status().isOk());
        saveImage(uploadProfileImage()).andExpect(status().isOk());

        requestUrl("jpg")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value(LIMITED))
                .andExpect(header().string("Retry-After", "86400"));
    }

    @Test
    @DisplayName("Spec#162 - 保存と URL の発行の両方の上限に当たったら、Retry-After は長いほうになる")
    void testUploadUrl_BothLimits_ReturnsLongerWait() throws Exception {
        saveFirstImage();
        for (int i = 0; i < 5; i++) {
            requestUrl("jpg").andExpect(status().isOk());
        }
        clock.advance(Duration.ofHours(1));
        saveImage(uploadProfileImage()).andExpect(status().isOk());

        requestUrl("jpg").andExpect(header().string("Retry-After", "86400"));
    }

    // ========== 審査の結果 ==========

    @Test
    @DisplayName("Spec#162 - 保存より先に「公開」が届いていれば、そのまま保存でき、取っておいた分は消える")
    void testPublishedBeforeSave_Saves() throws Exception {
        String key = uploadProfileImage();
        sendModeration(key, PUBLISHED).andExpect(status().isOk());

        saveImage(key).andExpect(status().isOk());

        assertThat(reloadUser().getProfileImageS3Key()).isEqualTo(key);
        assertThat(countStoredResults(key)).isZero();
        assertThat(countDetails(CodeConstants.TARGET_TYPE_PROFILE, user.getId())).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - 保存より先に「隔離」が届いていれば、保存は UPLOAD_QUARANTINED で断り、回数に数えない")
    void testQuarantinedBeforeSave_Refuses() throws Exception {
        saveFirstImage();
        String key = uploadProfileImage();
        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        saveImage(key)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));

        assertThat(reloadUser().getProfileImageS3Key()).isNotEqualTo(key);
        saveImage(uploadProfileImage()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#162 - 保存したあとに隔離されると既定の画像に戻り、同じ画像は設定し直せないが、別の画像にはすぐ変えられる")
    void testQuarantinedAfterSave_ResetsAndAllowsAnotherImage() throws Exception {
        saveFirstImage();
        String key = uploadProfileImage();
        saveImage(key).andExpect(status().isOk());

        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        assertThat(reloadUser().getProfileImageS3Key()).isNull();
        assertThat(countFileTasks(key)).isEqualTo(1);
        saveImage(key).andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));
        requestUrl("jpg").andExpect(status().isOk());
        saveImage(uploadProfileImage()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#162 - プロフィール画像の審査の記録は、画像を変えるたびに増える")
    void testProfileDetails_KeepHistory() throws Exception {
        for (int i = 0; i < 2; i++) {
            String key = uploadProfileImage();
            saveImage(key).andExpect(status().isOk());
            sendModeration(key, PUBLISHED).andExpect(status().isOk());
        }

        assertThat(countDetails(CodeConstants.TARGET_TYPE_PROFILE, user.getId())).isEqualTo(2);
    }

    // ========== 削除・更新 API ==========

    @Test
    @DisplayName("Spec#162 - 置いてから10分たった画像を削除すると、S3 のファイルもすぐ消える")
    void testDelete_OldFile_DeletesImmediately() throws Exception {
        String key = uploadProfileImage();
        saveImage(key);
        clock.advance(Duration.ofMinutes(10));

        deleteImage().andExpect(status().isNoContent());

        assertThat(reloadUser().getProfileImageS3Key()).isNull();
        verify(s3Service, timeout(3000)).deleteS3Object(key);
    }

    @Test
    @DisplayName("Spec#162 - 置いてから10分たっていない画像を削除しても、S3 のファイルはすぐには消さず、消す予約だけを残す")
    void testDelete_NewFile_IsDeferred() throws Exception {
        String key = uploadProfileImage();
        saveImage(key);
        clock.advance(Duration.ofMinutes(9));

        deleteImage().andExpect(status().isNoContent());

        assertThat(countFileTasks(key)).isEqualTo(1);
        verify(s3Service, never()).deleteS3Object(any());
    }

    @Test
    @DisplayName("Spec#162 - 他人の写真のキーが設定されたプロフィール画像を削除しても、その写真のファイルは消さない")
    void testDelete_SomeoneElsesFile_IsNotDeleted() throws Exception {
        String victimKey = newKey(createUser("victim", CodeConstants.ROLE_USER));
        s3Objects.put(victimKey, clock.instant());
        user.setProfileImageS3Key(victimKey);
        userRepository.saveAndFlush(user);
        clock.advance(Duration.ofMinutes(11));

        deleteImage().andExpect(status().isNoContent());

        assertThat(reloadUser().getProfileImageS3Key()).isNull();
        assertThat(countFileTasks(victimKey)).isZero();
        verify(s3Service, after(500).never()).deleteS3Object(any());
    }

    @Test
    @DisplayName("Spec#162 - プロフィールの更新 API に画像のキーを送っても 200 で、画像は変わらない")
    void testUpdateProfile_IgnoresImageKey() throws Exception {
        mockMvc.perform(put("/api/v1/users/me/profile")
                        .header("Authorization", bearer(user))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "username", "renamed",
                                "profileImageS3Key", "uploads/1/someone-else.jpg"))))
                .andExpect(status().isOk());

        assertThat(reloadUser().getUsername()).isEqualTo("renamed");
        assertThat(reloadUser().getProfileImageS3Key()).isNull();
    }
}
