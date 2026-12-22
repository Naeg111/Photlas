package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.support.ModerationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - 審査の結果とプレビュー画像の受け取り・取り置き・投稿への当てはめのテスト（3.17） */
class ModerationResultTest extends ModerationTestBase {

    private Photo postUploadedPhoto(String key) throws Exception {
        postPhoto(user, postRequest(key)).andExpect(status().isCreated());
        return findPostedPhoto(key);
    }

    private void verifyNoQuarantineMail() {
        verify(notificationService, never()).sendQuarantineNotification(any(), any(), any(), any());
    }

    // ========== 写真より先に届いた結果 ==========

    @Test
    @DisplayName("Spec#162 - 写真より先に届いた「公開」とプレビュー画像は取っておき、投稿のときに当てはめる")
    void testResultBeforePost_AppliedWhenPosted() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, PUBLISHED).andExpect(status().isOk());
        sendLqip(key, LQIP).andExpect(status().isOk());
        assertThat(countStoredResults(key)).isEqualTo(1);

        Photo photo = postUploadedPhoto(key);

        assertThat(photo.getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(photo.getLqipDataUrl()).isEqualTo(LQIP);
        assertThat(countPhotoDetails(photo)).isEqualTo(1);
        assertThat(countStoredResults(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - プレビュー画像だけが先に届いたときは、投稿は審査中のままプレビュー画像が付く")
    void testLqipBeforePost_KeepsPending() throws Exception {
        String key = uploadPhoto();
        sendLqip(key, LQIP).andExpect(status().isOk());

        Photo photo = postUploadedPhoto(key);

        assertThat(photo.getModerationStatus()).isEqualTo(PENDING);
        assertThat(photo.getLqipDataUrl()).isEqualTo(LQIP);
        assertThat(countPhotoDetails(photo)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 投稿のあとに届いた結果とプレビュー画像も当てはまる")
    void testResultAfterPost_Applied() throws Exception {
        Photo photo = postUploadedPhoto(uploadPhoto());

        sendModeration(photo.getS3ObjectKey(), PUBLISHED).andExpect(status().isOk());
        sendLqip(photo.getS3ObjectKey(), LQIP).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(reload(photo).getLqipDataUrl()).isEqualTo(LQIP);
        assertThat(countStoredResults(photo.getS3ObjectKey())).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 「隔離」が写真より先に届くと、そのキーの投稿は UPLOAD_QUARANTINED で断られ、タグも付かない")
    void testQuarantineBeforePost_RefusesPost() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        postPhoto(user, postRequest(key))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));

        verify(s3Service, never()).updateObjectTag(any(), any(), any());
        assertThat(countStoredResults(key)).isEqualTo(1);
        verifyNoQuarantineMail();
    }

    @Test
    @DisplayName("Spec#162 - ファイルが quarantined/ へ移ったあとの投稿も、UPLOAD_NOT_FOUND ではなく UPLOAD_QUARANTINED")
    void testQuarantineBeforePost_FileMoved_StillQuarantined() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED);
        s3Objects.remove(key);

        postPhoto(user, postRequest(key)).andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));
    }

    @Test
    @DisplayName("Spec#162 - 投稿上限に達していても、先に届いた「隔離」のほうを伝える")
    void testQuarantineBeforePost_ComesBeforeQuota() throws Exception {
        savePhotos(user, spot, 100, PUBLISHED);
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED);

        postPhoto(user, postRequest(key)).andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));
    }

    @Test
    @DisplayName("Spec#162 - 投稿の停止中は、先に届いた「隔離」より停止を伝える")
    void testQuarantineBeforePost_SuspensionComesFirst() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED);
        suspendUntil(user, LocalDateTime.now().plusDays(1));

        postPhoto(user, postRequest(key)).andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_SUSPENDED));

        jdbcTemplate.update("DELETE FROM account_sanctions WHERE user_id = ?", user.getId());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    @DisplayName("Spec#162 - 投稿の前に同じキーの結果が2回届いたら、順番によらず「隔離」が残る")
    void testTwoResultsBeforePost_QuarantineWins(boolean isQuarantineFirst) throws Exception {
        String key = uploadPhoto();
        sendModeration(key, isQuarantineFirst ? QUARANTINED : PUBLISHED).andExpect(status().isOk());
        sendModeration(key, isQuarantineFirst ? PUBLISHED : QUARANTINED).andExpect(status().isOk());

        assertThat(countStoredResults(key)).isEqualTo(1);
        postPhoto(user, postRequest(key)).andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));
    }

    @Test
    @DisplayName("Spec#162 - 投稿上限で断った投稿では、取っておいた結果が消えない")
    void testPostRefusedByQuota_KeepsStoredResult() throws Exception {
        savePhotos(user, spot, 100, PUBLISHED);
        String key = uploadPhoto();
        sendModeration(key, PUBLISHED);

        postPhoto(user, postRequest(key)).andExpect(status().isTooManyRequests());

        assertThat(countStoredResults(key)).isEqualTo(1);
    }

    // ========== 審査の結果で状態を変える写真 ==========

    @Test
    @DisplayName("Spec#162 - 審査中の写真に「隔離」が届くと、すぐ隔離になり、確定のあとにメールが届く。ファイルとキーはまだ動かない")
    void testQuarantinePendingPhoto() throws Exception {
        Photo photo = postUploadedPhoto(uploadPhoto());
        String key = photo.getS3ObjectKey();

        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);
        assertThat(s3Objects).containsKey(key);
        assertThat(countPhotoDetails(photo)).isEqualTo(1);
        verify(notificationService, timeout(3000))
                .sendQuarantineNotification(eq(user.getEmail()), eq(user.getUsername()), any(), any());
    }

    @Test
    @DisplayName("Spec#162 - S3 が使えなくても、「隔離」の結果の受け取りは成功する")
    void testQuarantine_S3Unavailable_StillAccepted() throws Exception {
        Photo photo = postUploadedPhoto(uploadPhoto());
        doThrow(new IllegalStateException("S3 の障害")).when(s3Service).moveIfExists(anyString(), anyString());
        doThrow(new IllegalStateException("S3 の障害")).when(s3Service).moveS3Object(anyString(), anyString());

        sendModeration(photo.getS3ObjectKey(), QUARANTINED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);
    }

    @ParameterizedTest
    @ValueSource(ints = {PUBLISHED, QUARANTINED, REMOVED})
    @DisplayName("Spec#162 - 審査中でない写真に「公開」が届いても、状態・ファイル・記録・メールのどれも変わらない")
    void testPublishResult_NotPending_ChangesNothing(int currentStatus) throws Exception {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, currentStatus);

        sendModeration(key, PUBLISHED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(currentStatus);
        assertThat(countPhotoDetails(photo)).isZero();
        assertThat(countStoredResults(key)).isZero();
        assertThat(countFileTasks(key)).isZero();
        verifyNoQuarantineMail();
    }

    @Test
    @DisplayName("Spec#162 - 管理者が承認した写真に「隔離」が届いても、公開のまま変わらない")
    void testQuarantineResult_ApprovedPhoto_ChangesNothing() throws Exception {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, PUBLISHED);

        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(countFileTasks(key)).isZero();
        verifyNoQuarantineMail();
    }

    @Test
    @DisplayName("Spec#162 - AI が公開にした写真に、投稿から1時間以内に「隔離」が届くと隔離される。記録は1行のまま")
    void testQuarantineResult_PublishedByAiWithinOneHour_Quarantines() throws Exception {
        Photo photo = postUploadedPhoto(uploadPhoto());
        sendModeration(photo.getS3ObjectKey(), PUBLISHED);
        setPostedAt(photo, LocalDateTime.now().minusMinutes(59));

        sendModeration(photo.getS3ObjectKey(), QUARANTINED).andExpect(status().isOk());

        Photo quarantined = photoRepository.findById(photo.getPhotoId()).orElseThrow();
        assertThat(quarantined.getModerationStatus()).isEqualTo(QUARANTINED);
        assertThat(countPhotoDetails(photo)).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - AI が公開にした写真でも、投稿から1時間を過ぎて届いた「隔離」では変わらない")
    void testQuarantineResult_PublishedByAiAfterOneHour_ChangesNothing() throws Exception {
        Photo photo = postUploadedPhoto(uploadPhoto());
        sendModeration(photo.getS3ObjectKey(), PUBLISHED);
        setPostedAt(photo, LocalDateTime.now().minusMinutes(61));

        sendModeration(photo.getS3ObjectKey(), QUARANTINED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
    }

    @Test
    @DisplayName("Spec#162 - 隔離済みでキーが quarantined/ に変わった写真への遅れた結果は、取っておかずに無視する")
    void testLateResult_MovedPhoto_IsNotStored() throws Exception {
        String key = newKey(user);
        Photo photo = savePhoto(user, spot, "quarantined/" + key, QUARANTINED);

        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        assertThat(countStoredResults(key)).isZero();
        assertThat(countFileTasks(key)).isZero();
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key);
    }

    @Test
    @DisplayName("Spec#162 - 本人が削除した写真に「隔離」が届くと、状態・記録・メールは変えず、ファイルの移動だけを予約する")
    void testQuarantineResult_RemovedPhoto_OnlySchedulesFileMove() throws Exception {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, REMOVED);

        sendModeration(key, QUARANTINED).andExpect(status().isOk());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(REMOVED);
        assertThat(countPhotoDetails(photo)).isZero();
        assertThat(countFileTasks(key)).isEqualTo(1);
        verifyNoQuarantineMail();
    }

    // ========== 受け付けない値 ==========

    @ParameterizedTest
    @ValueSource(strings = {"1001", "1004", "9999", "\"PENDING_REVIEW\"", "\"REMOVED\"", "\"PUBLISHED\"", "null"})
    @DisplayName("Spec#162 - 状態が 1002・1003 以外の結果は 400 で、何も変わらない")
    void testInvalidStatus_ReturnsBadRequest(String statusJson) throws Exception {
        Photo photo = savePhoto(user, spot, uploadPhoto(), PENDING);

        sendModeration(photo.getS3ObjectKey(), objectMapper.readValue(statusJson, Object.class))
                .andExpect(status().isBadRequest());

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PENDING);
        assertThat(countStoredResults(photo.getS3ObjectKey())).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "uploads/%d/not-a-uuid.jpg",
            "uploads/%d/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.exe",
            "other/%d/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg",
            "quarantined/uploads/%d/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg",
            "uploads/%d/../0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg",
            "uploads/99999999/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg",
            "uploads/99999999999999999999999/0b8f2a52-9d4e-4a58-9d43-1f6f0a6d2b11.jpg"
    })
    @DisplayName("Spec#162 - でたらめな形のキーと、いないユーザーのキーは 400 で、取っておかない")
    void testInvalidKey_ReturnsBadRequest(String keyFormat) throws Exception {
        String key = keyFormat.replace("%d", user.getId().toString());

        sendModeration(key, PUBLISHED).andExpect(status().isBadRequest());
        sendLqip(key, LQIP).andExpect(status().isBadRequest());

        assertThat(countStoredResults(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - キーのない結果は 400")
    void testMissingKey_ReturnsBadRequest() throws Exception {
        sendModeration(null, PUBLISHED).andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "https://example.com/tracker.png",
            "javascript:alert(1)",
            "data:text/html;base64,PHNjcmlwdD4=",
            "data:image/webp;base64,AAAA\" onerror=\"alert(1)"
    })
    @DisplayName("Spec#162 - 画像の data URL の形でないプレビュー画像は 400 で、取っておかない")
    void testInvalidLqip_ReturnsBadRequest(String lqipDataUrl) throws Exception {
        String key = uploadPhoto();

        sendLqip(key, lqipDataUrl).andExpect(status().isBadRequest());

        assertThat(countStoredResults(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - プロフィール画像のキーのプレビュー画像は受け付けない")
    void testLqip_ProfileImageKey_ReturnsBadRequest() throws Exception {
        sendLqip(uploadProfileImage(), LQIP).andExpect(status().isBadRequest());
    }
}
