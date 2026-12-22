package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.repository.PhotoRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Spec#54: QuarantineServiceのユニットテスト
 */
@ExtendWith(MockitoExtension.class)
public class QuarantineServiceTest {

    @Mock
    private S3Service s3Service;

    @Mock
    private PhotoRepository photoRepository;

    @Mock
    private RowLockService rowLockService;

    @Mock
    private UploadFileTaskService uploadFileTaskService;

    @InjectMocks
    private QuarantineService quarantineService;

    private Photo testPhoto;

    @BeforeEach
    void setUp() {
        testPhoto = new Photo();
        testPhoto.setPhotoId(1L);
        testPhoto.setS3ObjectKey("uploads/1/abc.jpg");
    }

    // ===== quarantinePhoto テスト =====

    @Test
    @DisplayName("Spec#162 - 隔離時は状態だけを変えてファイルの移動を予約し、S3 のファイルとキーはまだ動かさない")
    void testQuarantinePhoto_ChangesStatusAndSchedulesMove() {
        testPhoto.setPublishedByAi(true);

        quarantineService.quarantinePhoto(testPhoto);

        assertThat(testPhoto.getModerationStatus()).isEqualTo(CodeConstants.MODERATION_STATUS_QUARANTINED);
        assertThat(testPhoto.isPublishedByAi()).isFalse();
        assertThat(testPhoto.getS3ObjectKey()).isEqualTo("uploads/1/abc.jpg");
        verify(photoRepository).save(testPhoto);
        verify(uploadFileTaskService).scheduleQuarantine(testPhoto);
        verifyNoInteractions(s3Service);
    }

    // ===== restorePhoto テスト =====

    @Test
    @DisplayName("Spec#54 - 復元時に元画像がquarantined/プレフィックスから元の場所に戻される")
    void testRestorePhoto_MovesOriginalImageBack() {
        testPhoto.setS3ObjectKey("quarantined/uploads/1/abc.jpg");
        when(s3Service.moveIfExists(anyString(), anyString())).thenReturn(true);

        quarantineService.restorePhoto(testPhoto);

        verify(s3Service).moveIfExists(
                eq("quarantined/uploads/1/abc.jpg"),
                eq("uploads/1/abc.jpg"));
    }

    @Test
    @DisplayName("Spec#54 - 復元時にサムネイルが元の場所に戻される")
    void testRestorePhoto_MovesThumbnailBack() {
        testPhoto.setS3ObjectKey("quarantined/uploads/1/abc.jpg");
        when(s3Service.moveIfExists(anyString(), anyString())).thenReturn(true);

        quarantineService.restorePhoto(testPhoto);

        verify(s3Service).moveIfExists(
                eq("quarantined/thumbnails/uploads/1/abc.webp"),
                eq("thumbnails/uploads/1/abc.webp"));
    }

    @Test
    @DisplayName("Spec#54 - 復元時にDBのs3_object_keyからquarantined/プレフィックスが除去される")
    void testRestorePhoto_UpdatesS3ObjectKey() {
        testPhoto.setS3ObjectKey("quarantined/uploads/1/abc.jpg");
        when(s3Service.moveIfExists(anyString(), anyString())).thenReturn(true);

        quarantineService.restorePhoto(testPhoto);

        assertThat(testPhoto.getS3ObjectKey()).isEqualTo("uploads/1/abc.jpg");
        verify(photoRepository).save(testPhoto);
    }

    @Test
    @DisplayName("Spec#162 - 移す予約のない、審査中などの写真の承認では、S3 に触らない")
    void testRestorePhoto_NotQuarantined_DoesNothing() {
        quarantineService.restorePhoto(testPhoto);

        verifyNoInteractions(s3Service);
        assertThat(testPhoto.getS3ObjectKey()).isEqualTo("uploads/1/abc.jpg");
    }

    @Test
    @DisplayName("Spec#162 - 隔離した写真のファイルがどこにもなければ、公開せずにエラーにする")
    void testRestorePhoto_FileMissing_Throws() {
        testPhoto.setS3ObjectKey("quarantined/uploads/1/abc.jpg");

        assertThatThrownBy(() -> quarantineService.restorePhoto(testPhoto)).isInstanceOf(IllegalStateException.class);
        assertThat(testPhoto.getS3ObjectKey()).isEqualTo("quarantined/uploads/1/abc.jpg");
    }

    // ===== ヘルパーメソッドテスト =====

    @Test
    @DisplayName("Spec#54 - toQuarantinedKeyでプレフィックスが付与される")
    void testToQuarantinedKey() {
        assertThat(QuarantineService.toQuarantinedKey("uploads/1/abc.jpg"))
                .isEqualTo("quarantined/uploads/1/abc.jpg");
    }

    @Test
    @DisplayName("Spec#54 - toQuarantinedKeyで既にプレフィックスがある場合は二重付与されない")
    void testToQuarantinedKey_AlreadyQuarantined() {
        assertThat(QuarantineService.toQuarantinedKey("quarantined/uploads/1/abc.jpg"))
                .isEqualTo("quarantined/uploads/1/abc.jpg");
    }

    @Test
    @DisplayName("Spec#54 - fromQuarantinedKeyでプレフィックスが除去される")
    void testFromQuarantinedKey() {
        assertThat(QuarantineService.fromQuarantinedKey("quarantined/uploads/1/abc.jpg"))
                .isEqualTo("uploads/1/abc.jpg");
    }

    @Test
    @DisplayName("Spec#54 - fromQuarantinedKeyでプレフィックスがない場合はそのまま返す")
    void testFromQuarantinedKey_NotQuarantined() {
        assertThat(QuarantineService.fromQuarantinedKey("uploads/1/abc.jpg"))
                .isEqualTo("uploads/1/abc.jpg");
    }

    @Test
    @DisplayName("Spec#54 - toThumbnailKeyで正しいサムネイルキーが導出される")
    void testToThumbnailKey() {
        assertThat(QuarantineService.toThumbnailKey("uploads/1/abc.jpg"))
                .isEqualTo("thumbnails/uploads/1/abc.webp");
    }

    @Test
    @DisplayName("Spec#54 - toThumbnailKeyでquarantined/プレフィックス付きキーも正しく変換される")
    void testToThumbnailKey_Quarantined() {
        assertThat(QuarantineService.toThumbnailKey("quarantined/uploads/1/abc.jpg"))
                .isEqualTo("thumbnails/quarantined/uploads/1/abc.webp");
    }
}
