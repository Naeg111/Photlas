package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.User;
import com.photlas.backend.support.ModerationTestBase;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - 審査の結果の受け取り・投稿・承認・ファイルの移動が重なったときのテスト（本物の PostgreSQL で順番を作る） */
class ModerationConcurrencyTest extends ModerationTestBase {

    @Autowired
    private UploadFileTaskService uploadFileTaskService;
    @Autowired
    private AdminModerationService adminModerationService;
    @Autowired
    private TransactionTemplate transactionTemplate;
    @Autowired
    private RowLockService rowLockService;
    @Autowired
    private AccountCleanupService accountCleanupService;

    private final ExecutorService executor = Executors.newFixedThreadPool(2);

    @AfterEach
    void shutDownExecutor() {
        executor.shutdownNow();
    }

    private <T> Future<T> start(Callable<T> task) {
        return executor.submit(task);
    }

    /** 相手がロックを待ち始めるだけの時間、まだ終わっていないことを確かめる。 */
    private void assertStillWaiting(Future<?> future) throws InterruptedException {
        Thread.sleep(500);
        assertThat(future.isDone()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(ints = {CodeConstants.MODERATION_STATUS_PUBLISHED, CodeConstants.MODERATION_STATUS_QUARANTINED})
    @DisplayName("Spec#162 - 投稿の確定を待っているあいだに届いた結果は、投稿のあとに当てはまり、取り残されない")
    void testResultArrivesWhilePosting_IsApplied(int result) throws Exception {
        String key = uploadPhoto();
        CountDownLatch isTagging = new CountDownLatch(1);
        CountDownLatch canFinishPost = new CountDownLatch(1);
        // 投稿を、ロックを持ったまま（タグ付けのところで）止める
        doAnswer(call -> {
            isTagging.countDown();
            canFinishPost.await(10, TimeUnit.SECONDS);
            return null;
        }).when(s3Service).updateObjectTag(eq(key), anyString(), anyString());

        Future<Integer> post = start(() -> postPhoto(user, postRequest(key)).andReturn().getResponse().getStatus());
        assertThat(isTagging.await(10, TimeUnit.SECONDS)).isTrue();
        Future<Integer> callback = start(() -> sendModeration(key, result).andReturn().getResponse().getStatus());
        assertStillWaiting(callback);
        canFinishPost.countDown();

        assertThat(post.get(10, TimeUnit.SECONDS)).isEqualTo(201);
        assertThat(callback.get(10, TimeUnit.SECONDS)).isEqualTo(200);
        assertThat(findPostedPhoto(key).getModerationStatus()).isEqualTo(result);
        assertThat(countStoredResults(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 「公開」のあと、投稿の S3 の確認中に「隔離」が届いたら、古い「公開」を使わずに投稿を断る")
    void testQuarantineArrivesDuringS3Check_RefusesPost() throws Exception {
        String key = uploadPhoto();
        sendModeration(key, PUBLISHED);
        doAnswer(call -> {
            runInOtherThread(() -> sendModeration(key, QUARANTINED));
            return true;
        }).when(s3Service).existsInS3(key);

        postPhoto(user, postRequest(key))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UPLOAD_QUARANTINED"));

        assertThat(photoRepository.findByS3ObjectKey(key)).isEmpty();
    }

    @Test
    @DisplayName("Spec#162 - ファイルを移している最中に承認しても、移し終わるのを待ってから元に戻し、キーとファイルの場所がずれない")
    void testApproveWhileMoving_StaysConsistent() throws Exception {
        String key = uploadPhoto();
        Photo photo = savePhoto(user, spot, key, PENDING);
        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));
        Long taskId = uploadFileTaskService.findDueTaskIds().get(0);
        CountDownLatch isMoving = new CountDownLatch(1);
        CountDownLatch canFinishMove = new CountDownLatch(1);
        doAnswer(call -> {
            isMoving.countDown();
            canFinishMove.await(10, TimeUnit.SECONDS);
            s3Objects.put("quarantined/" + key, s3Objects.remove(key));
            return true;
        }).when(s3Service).moveIfExists(key, "quarantined/" + key);

        Future<?> move = executor.submit(() -> uploadFileTaskService.run(taskId));
        assertThat(isMoving.await(10, TimeUnit.SECONDS)).isTrue();
        Future<?> approve = executor.submit(() -> adminModerationService.approvePhoto(photo.getPhotoId()));
        assertStillWaiting(approve);
        canFinishMove.countDown();
        move.get(10, TimeUnit.SECONDS);
        approve.get(10, TimeUnit.SECONDS);

        assertThat(reload(photo).getModerationStatus()).isEqualTo(PUBLISHED);
        assertThat(reload(photo).getS3ObjectKey()).isEqualTo(key);
        assertThat(s3Objects).containsOnlyKeys(key);
    }

    @Test
    @DisplayName("Spec#162 - 同じ予約を2つ同時に実行しても、1回だけ処理する")
    void testRunSameTaskTwice_ProcessesOnce() throws Exception {
        String key = uploadProfileImage();
        sendModeration(key, QUARANTINED);
        clock.advance(Duration.ofMinutes(11));
        Long taskId = uploadFileTaskService.findDueTaskIds().get(0);
        CountDownLatch isMoving = new CountDownLatch(1);
        CountDownLatch canFinishMove = new CountDownLatch(1);
        doAnswer(call -> {
            isMoving.countDown();
            canFinishMove.await(10, TimeUnit.SECONDS);
            return true;
        }).when(s3Service).moveIfExists(key, "quarantined/" + key);

        Future<?> first = executor.submit(() -> uploadFileTaskService.run(taskId));
        assertThat(isMoving.await(10, TimeUnit.SECONDS)).isTrue();
        uploadFileTaskService.run(taskId);
        canFinishMove.countDown();
        first.get(10, TimeUnit.SECONDS);

        verify(s3Service, times(1)).moveIfExists(key, "quarantined/" + key);
        assertThat(countFileTasks(key)).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 投稿者が写真を編集しているあいだに隔離されても、編集の保存で状態が元に戻らない")
    void testEditPhotoWhileQuarantined_KeepsQuarantine() throws Exception {
        Photo photo = savePhoto(user, spot, uploadPhoto(), PENDING);

        transactionTemplate.executeWithoutResult(status -> {
            Photo editing = photoRepository.findById(photo.getPhotoId()).orElseThrow();
            runInOtherThread(() -> sendModeration(photo.getS3ObjectKey(), QUARANTINED));
            editing.setPlaceName("編集した場所");
        });

        assertThat(reload(photo).getPlaceName()).isEqualTo("編集した場所");
        assertThat(reload(photo).getModerationStatus()).isEqualTo(QUARANTINED);
    }

    @Test
    @DisplayName("Spec#162 - 表示名を変えているあいだにプロフィール画像が隔離されても、画像が元に戻らない")
    void testEditUserWhileImageQuarantined_KeepsReset() throws Exception {
        String key = uploadProfileImage();
        user.setProfileImageS3Key(key);
        userRepository.saveAndFlush(user);

        transactionTemplate.executeWithoutResult(status -> {
            User editing = userRepository.findById(user.getId()).orElseThrow();
            runInOtherThread(() -> sendModeration(key, QUARANTINED));
            editing.setUsername("renamed");
        });

        assertThat(reloadUser().getUsername()).isEqualTo("renamed");
        assertThat(reloadUser().getProfileImageS3Key()).isNull();
    }

    @Test
    @DisplayName("Spec#163 - 写真を拒否するときは、写真より先にユーザーをロックする")
    void testRejectPhoto_LocksUserBeforePhoto() {
        Photo photo = savePhoto(user, spot, uploadPhoto(), PENDING);

        Future<?> reject = transactionTemplate.execute(status -> {
            rowLockService.lockUser(user.getId());
            Future<?> started = executor.submit(
                    () -> adminModerationService.rejectPhoto(photo.getPhotoId(), "違反"));
            assertDoesNotThrow(() -> assertStillWaiting(started));
            // 逆の順だと、ここで写真のロックを持つ相手とお互いに待ち合ってしまう
            assertThat(rowLockService.findAndLockPhoto(photo.getPhotoId())).isPresent();
            return started;
        });

        assertDoesNotThrow(() -> reject.get(10, TimeUnit.SECONDS));
        assertThat(reload(photo).getModerationStatus()).isEqualTo(REMOVED);
    }

    @Test
    @DisplayName("Spec#163 - 退会者を完全に消すときも、写真より先にユーザーをロックする")
    void testDeleteUserPermanently_LocksUserBeforePhoto() {
        Photo photo = savePhoto(user, spot, uploadPhoto(), PENDING);

        Future<?> deletion = transactionTemplate.execute(status -> {
            rowLockService.lockUser(user.getId());
            Future<?> started = executor.submit(() -> accountCleanupService.deleteUserPermanently(user));
            assertDoesNotThrow(() -> assertStillWaiting(started));
            assertThat(rowLockService.findAndLockPhoto(photo.getPhotoId())).isPresent();
            return started;
        });

        assertDoesNotThrow(() -> deletion.get(10, TimeUnit.SECONDS));
        assertThat(userRepository.findById(user.getId())).isEmpty();
        assertThat(photoRepository.findById(photo.getPhotoId())).isEmpty();
    }

    private void runInOtherThread(Callable<?> task) {
        assertDoesNotThrow(() -> start(task).get(10, TimeUnit.SECONDS));
    }
}
