package com.photlas.backend.service;

import com.photlas.backend.dto.ReportRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.User;
import com.photlas.backend.support.ModerationTestBase;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.time.Duration;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Spec#162 - 隔離したファイルの移動・削除と、定期処理のテスト（3.17・3.18） */
@ExtendWith(OutputCaptureExtension.class)
class UploadMaintenanceServiceTest extends ModerationTestBase {

    @Autowired
    private UploadMaintenanceService maintenanceService;
    @Autowired
    private UploadFileTaskService uploadFileTaskService;
    @Autowired
    private AdminModerationService adminModerationService;
    @Autowired
    private ReportService reportService;
    @Autowired
    private AccountCleanupService accountCleanupService;
    @Autowired
    private AccountService accountService;

    /** 審査中の写真を投稿済みにして、隔離の結果を届ける。 */
    private Photo quarantinePhoto(String key) throws Exception {
        Photo photo = savePhoto(user, spot, key, PENDING);
        sendModeration(key, QUARANTINED);
        return photo;
    }

    private void reportTwice(java.util.function.Consumer<User> report) {
        report.accept(createUser("reporter1", CodeConstants.ROLE_USER));
        report.accept(createUser("reporter2", CodeConstants.ROLE_USER));
    }

    private void reportPhotoTwice(Photo photo) {
        reportTwice(reporter -> reportService.createReport(photo.getPhotoId(),
                new ReportRequest(CodeConstants.REASON_VIOLENCE, "暴力的"), reporter.getId()));
    }

    // ========== 隔離したファイルの移動 ==========

    @Test
    @DisplayName("Spec#162 - 隔離のファイルは、置いてから10分たつまでは動かさず、たったら元画像とサムネイルを移してキーを書き換える")
    void testQuarantine_MovesFilesAfterTenMinutes() throws Exception {
        String key = uploadPhoto();
        s3Objects.put(thumbnailOf(key), clock.instant());
        Photo photo = quarantinePhoto(key);

        clock.advance(Duration.ofMinutes(9));
        maintenanceService.runMaintenance();
        assertThat(s3Objects).containsOnlyKeys(key, thumbnailOf(key));
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);

        clock.advance(Duration.ofMinutes(2));
        maintenanceService.runMaintenance();
        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key, "quarantined/" + thumbnailOf(key));
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key);
        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - サムネイルがまだないときは元画像だけを移し、あとからできたサムネイルを次の回で移す")
    void testQuarantine_MovesThumbnailLater() throws Exception {
        String key = uploadPhoto();
        quarantinePhoto(key);
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();
        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
        assertThat(countFileTasks(key)).isEqualTo(1);

        s3Objects.put(thumbnailOf(key), clock.instant());
        maintenanceService.runMaintenance();

        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key, "quarantined/" + thumbnailOf(key));
        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 置いてから1日を過ぎたら、サムネイルを待つのをやめる")
    void testQuarantine_StopsWaitingForThumbnailAfterOneDay() throws Exception {
        String key = uploadPhoto();
        quarantinePhoto(key);
        clock.advance(Duration.ofHours(23));
        maintenanceService.runMaintenance();
        assertThat(countFileTasks(key)).isEqualTo(1);

        clock.advance(Duration.ofHours(2));
        maintenanceService.runMaintenance();
        assertThat(countFileTasks(key)).isZero();

        clearInvocations(s3Service);
        maintenanceService.runMaintenance();
        verify(s3Service, never()).moveIfExists(any(), any());
    }

    @Test
    @DisplayName("Spec#162 - 元のファイルが見つからないときは、その件を終わりにする")
    void testQuarantine_FileMissing_Finishes() throws Exception {
        String key = newKey(user);
        quarantinePhoto(key);
        clock.advance(Duration.ofMinutes(11));

        maintenanceService.runMaintenance();

        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - ファイルを移したあとで DB の確定に失敗していても、次の回でキーを書き換えて終わる")
    void testQuarantine_AlreadyMoved_CompletesNextTime() throws Exception {
        String key = uploadPhoto();
        Photo photo = quarantinePhoto(key);
        clock.advance(Duration.ofMinutes(11));
        s3Objects.put("quarantined/" + key, s3Objects.remove(key));
        s3Objects.put("quarantined/" + thumbnailOf(key), clock.instant());

        maintenanceService.runMaintenance();

        assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key);
        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 投稿より先に届いた「隔離」のファイルも、10分たったら移る。そのあとの投稿も断る")
    void testQuarantineBeforePost_MovesFile() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));

        maintenanceService.runMaintenance();

        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
        assertThat(postPhoto(user, postRequest(key)).andReturn().getResponse().getContentAsString())
                .contains("UPLOAD_QUARANTINED");
    }

    @Test
    @DisplayName("Spec#162 - 本人が削除した写真のファイルも移り、キーが書き換わる（状態は削除済みのまま）")
    void testQuarantineRemovedPhoto_MovesFile() throws Exception {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, REMOVED);
        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));

        maintenanceService.runMaintenance();

        assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key);
        assertThat(reload(photo).getModerationStatus()).isEqualTo(REMOVED);
    }

    @Test
    @DisplayName("Spec#162 - 隔離されたプロフィール画像は、10分たったら元画像だけが移る")
    void testQuarantinedProfileImage_MovesFile() throws Exception {
        String key = uploadProfileImage();
        user.setProfileImageS3Key(key);
        userRepository.saveAndFlush(user);
        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));

        maintenanceService.runMaintenance();

        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
        assertThat(countFileTasks(key)).isZero();
    }

    // ========== 通報 ==========

    @Test
    @DisplayName("Spec#162 - 投稿から10分たった写真が通報で隔離されると、DB の確定のあとすぐにファイルが移る")
    void testReportedPhoto_MovesImmediately() {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, PUBLISHED);
        setPostedAt(photo, LocalDateTime.now().minusMinutes(11));

        reportPhotoTwice(photo);

        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() ->
                assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key));
        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
    }

    @Test
    @DisplayName("Spec#162 - 投稿から10分たっていない写真が通報で隔離されても、ファイルはすぐには移らない")
    void testReportedNewPhoto_IsDeferred() {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, PUBLISHED);

        reportPhotoTwice(photo);
        maintenanceService.runMaintenance();

        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);
        assertThat(s3Objects).containsOnlyKeys(key);
        assertThat(countFileTasks(key)).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - 通報で外れたプロフィール画像は、ファイルが移り、同じ画像を設定し直せない")
    void testReportedProfileImage_MovesFile() throws Exception {
        String key = uploadProfileImage();
        user.setProfileImageS3Key(key);
        userRepository.saveAndFlush(user);

        reportTwice(reporter -> reportService.createProfileReport(user.getId(),
                new ReportRequest(CodeConstants.REASON_ADULT_CONTENT, "不適切"), reporter.getId()));
        assertThat(reloadUser().getProfileImageS3Key()).isNull();
        assertThat(countStoredResults(key)).isEqualTo(1);

        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();
        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
    }

    @Test
    @DisplayName("Spec#162 - 他人の写真のキーが設定されたプロフィール画像は、通報で外しても、その写真のファイルは動かさない")
    void testReportedProfileImage_SomeoneElsesFile_IsNotMoved() {
        User victim = createUser("victim", CodeConstants.ROLE_USER);
        String victimKey = newKey(victim);
        s3Objects.put(victimKey, clock.instant());
        Photo victimPhoto = savePhoto(victim, spot, victimKey, PUBLISHED);
        user.setProfileImageS3Key(victimKey);
        userRepository.saveAndFlush(user);

        reportTwice(reporter -> reportService.createProfileReport(user.getId(),
                new ReportRequest(CodeConstants.REASON_COPYRIGHT_INFRINGEMENT, "他人の写真"), reporter.getId()));
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();

        assertThat(reloadUser().getProfileImageS3Key()).isNull();
        assertThat(s3Objects).containsOnlyKeys(victimKey);
        assertThat(countStoredResults(victimKey)).isZero();
        assertThat(reload(victimPhoto).getModerationStatus()).isEqualTo(PUBLISHED);
    }

    // ========== 管理者の承認 ==========

    @Test
    @DisplayName("Spec#162 - まだ移していない写真を承認すると、状態だけが変わり、あとの定期処理でもファイルは移らない")
    void testApprove_BeforeMove_KeepsFile() throws Exception {
        String key = uploadPhoto();
        Photo photo = quarantinePhoto(key);

        adminModerationService.approvePhoto(photo.getPhotoId());
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);
        assertThat(s3Objects).containsOnlyKeys(key);
    }

    @Test
    @DisplayName("Spec#162 - 元画像だけを移した写真を承認すると、元画像が戻り、あとからできたサムネイルも移らない")
    void testApprove_ThumbnailMissing_Succeeds() throws Exception {
        String key = uploadPhoto();
        Photo photo = quarantinePhoto(key);
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();

        adminModerationService.approvePhoto(photo.getPhotoId());
        s3Objects.put(thumbnailOf(key), clock.instant());
        maintenanceService.runMaintenance();

        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);
        assertThat(s3Objects).containsOnlyKeys(key, thumbnailOf(key));
    }

    @Test
    @DisplayName("Spec#162 - ファイルを移したあとで DB の確定に失敗した写真も、承認するとファイルが元の場所に戻る")
    void testApprove_KeyOutOfSync_RestoresFile() throws Exception {
        String key = uploadPhoto();
        Photo photo = quarantinePhoto(key);
        s3Objects.put("quarantined/" + key, s3Objects.remove(key));

        adminModerationService.approvePhoto(photo.getPhotoId());

        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);
        assertThat(s3Objects).containsOnlyKeys(key);
    }

    @Test
    @DisplayName("Spec#162 - 移す直前に承認されていたら、予約が残っていてもファイルを移さない")
    void testRun_PublishedPhoto_DoesNotMove() throws Exception {
        String key = uploadPhoto();
        Photo photo = quarantinePhoto(key);
        jdbcTemplate.update("UPDATE photos SET moderation_status = ? WHERE photo_id = ?", PUBLISHED, photo.getPhotoId());
        clock.advance(Duration.ofMinutes(11));

        uploadFileTaskService.findDueTaskIds().forEach(uploadFileTaskService::run);

        assertThat(s3Objects).containsOnlyKeys(key);
        assertThat(countFileTasks(key)).isZero();
    }

    // ========== プロフィール画像の削除 ==========

    @Test
    @DisplayName("Spec#162 - すぐに消さなかったプロフィール画像は、10分たったら定期処理で消える")
    void testDeleteTask_DeletesFile() throws Exception {
        String key = uploadProfileImage();
        jdbcTemplate.update("INSERT INTO upload_file_tasks (s3_object_key, user_id, task_type, uploaded_at)"
                        + " VALUES (?, ?, ?, ?)",
                key, user.getId(), CodeConstants.UPLOAD_FILE_TASK_DELETE, LocalDateTime.now(clock));
        maintenanceService.runMaintenance();
        assertThat(s3Objects).containsKey(key);

        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();

        assertThat(s3Objects).isEmpty();
        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 消す予約のある画像が隔離されたら、消さずに隔離の場所へ移す")
    void testDeleteTask_QuarantineTakesPriority() throws Exception {
        String key = uploadProfileImage();
        jdbcTemplate.update("INSERT INTO upload_file_tasks (s3_object_key, user_id, task_type, uploaded_at)"
                        + " VALUES (?, ?, ?, ?)",
                key, user.getId(), CodeConstants.UPLOAD_FILE_TASK_DELETE, LocalDateTime.now(clock));

        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();

        assertThat(s3Objects).containsOnlyKeys("quarantined/" + key);
    }

    // ========== 取りこぼしと後片付け ==========

    @Test
    @DisplayName("Spec#162 - 写真がすでにあるのに残っていた結果を、定期処理が当てはめる")
    void testMissedPhotoResult_IsApplied() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, PUBLISHED);
        sendLqip(key, LQIP);
        Photo photo = savePhoto(user, spot, key, PENDING);

        maintenanceService.runMaintenance();

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(reload(photo).getLqipDataUrl()).isEqualTo(LQIP);
        assertThat(countStoredResults(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 写真がすでにあるのに残っていた「隔離」も当てはめ、10分たったらファイルとキーが移る")
    void testMissedQuarantine_IsApplied() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, QUARANTINED);
        Photo photo = savePhoto(user, spot, key, PENDING);

        maintenanceService.runMaintenance();
        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);

        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo("quarantined/" + key);
    }

    @Test
    @DisplayName("Spec#162 - プロフィール画像がすでに保存されているのに残っていた「隔離」を、定期処理が当てはめる")
    void testMissedProfileResult_IsApplied() throws Exception {
        String key = uploadProfileImage();
        sendModeration(key, QUARANTINED);
        user.setProfileImageS3Key(key);
        userRepository.saveAndFlush(user);

        maintenanceService.runMaintenance();

        assertThat(reloadUser().getProfileImageS3Key()).isNull();
    }

    @Test
    @DisplayName("Spec#162 - 投稿されないまま2日たった結果だけを消し、「隔離」は消さない")
    void testDeleteExpiredResults() throws Exception {
        String published = uploadPhoto();
        String lqipOnly = uploadPhoto();
        String quarantined = uploadPhoto();
        sendModeration(published, PUBLISHED);
        sendLqip(lqipOnly, LQIP);
        sendModeration(quarantined, QUARANTINED);

        clock.advance(Duration.ofHours(47));
        maintenanceService.deleteExpiredResults();
        assertThat(countStoredResults(published)).isEqualTo(1);

        clock.advance(Duration.ofHours(2));
        maintenanceService.deleteExpiredResults();
        assertThat(countStoredResults(published)).isZero();
        assertThat(countStoredResults(lqipOnly)).isZero();
        assertThat(countStoredResults(quarantined)).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - 1件が失敗しても残りを処理し、警報が数えるログは1回の実行につき1行だけ出す。失敗した件は次の回でやり直す")
    void testRunMaintenance_OneFailure_ContinuesAndLogsOnce(CapturedOutput output) throws Exception {
        String broken = uploadPhoto();
        String broken2 = uploadPhoto();
        String healthy = uploadPhoto();
        quarantinePhoto(broken);
        quarantinePhoto(broken2);
        quarantinePhoto(healthy);
        clock.advance(Duration.ofMinutes(11));
        when(s3Service.moveIfExists(eq(broken), anyString())).thenThrow(new IllegalStateException("S3 の障害"));
        when(s3Service.moveIfExists(eq(broken2), anyString())).thenThrow(new IllegalStateException("S3 の障害"));

        maintenanceService.runMaintenance();

        assertThat(s3Objects).containsKey("quarantined/" + healthy);
        assertThat(countFileTasks(broken)).isEqualTo(1);
        assertThat(output.getAll().split(UploadMaintenanceService.FAILURE_LOG, -1)).hasSize(2);
    }

    // ========== 退会 ==========

    @Test
    @DisplayName("Spec#162 - ユーザーの物理削除で、取っておいた結果と、隔離したファイル（移す前・移したあと）が消える")
    void testDeleteUserPermanently_DeletesResultsAndFiles() throws Exception {
        String moved = uploadPhoto();
        sendModeration(moved, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));
        maintenanceService.runMaintenance();
        String notMoved = uploadProfileImage();
        sendModeration(notMoved, QUARANTINED);
        sendModeration(uploadPhoto(), PUBLISHED);

        accountCleanupService.deleteUserPermanently(reloadUser());

        assertThat(s3Objects).doesNotContainKeys("quarantined/" + moved, notMoved);
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM upload_results", Integer.class)).isZero();
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM upload_file_tasks", Integer.class)).isZero();
        assertThat(userRepository.findById(user.getId())).isEmpty();
    }

    @Test
    @DisplayName("Spec#162 - 新規登録の取り消しでも、取っておいた結果とファイルが消え、取り消しは成功する")
    void testCancelRegistration_DeletesResultsAndFiles() throws Exception {
        String key = uploadProfileImage();
        sendModeration(key, QUARANTINED);

        accountService.cancelRegistration(user.getEmail());

        assertThat(s3Objects).isEmpty();
        assertThat(countStoredResults(key)).isZero();
        assertThat(userRepository.findById(user.getId())).isEmpty();
    }
}
