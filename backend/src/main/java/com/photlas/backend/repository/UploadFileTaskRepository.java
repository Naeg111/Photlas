package com.photlas.backend.repository;

import com.photlas.backend.entity.UploadFileTask;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/** Spec#162: アップロードしたファイルを S3 で動かす予約のリポジトリ */
public interface UploadFileTaskRepository extends JpaRepository<UploadFileTask, Long> {

    Optional<UploadFileTask> findByS3ObjectKey(String s3ObjectKey);

    List<UploadFileTask> findByUserId(Long userId);

    /** 動かしてよい時刻になった予約を、古い順に返す。 */
    @Query("SELECT t.id FROM UploadFileTask t WHERE t.uploadedAt <= :uploadedBefore ORDER BY t.uploadedAt, t.id")
    List<Long> findDueTaskIds(@Param("uploadedBefore") LocalDateTime uploadedBefore);

    /** 予約の写真の ID だけを読む（行をロックする前に読むと、エンティティが古い値のまま残るため）。 */
    @Query("SELECT t.photoId FROM UploadFileTask t WHERE t.id = :taskId")
    Optional<Long> findPhotoIdByTaskId(@Param("taskId") Long taskId);

    /** 予約の行をロックして読む。ほかの処理がロックしていれば、待たずに空を返す。 */
    @Query(value = "SELECT * FROM upload_file_tasks WHERE id = :taskId FOR UPDATE SKIP LOCKED", nativeQuery = true)
    Optional<UploadFileTask> findByIdSkipLocked(@Param("taskId") Long taskId);

    /** 指定したファイルの、指定した種類の予約を消す（なければ何もしない）。 */
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM UploadFileTask t WHERE t.s3ObjectKey = :s3ObjectKey AND t.taskType = :taskType")
    int deleteByKeyAndType(@Param("s3ObjectKey") String s3ObjectKey, @Param("taskType") Integer taskType);

    /** 写真のファイルの予約を消す。 */
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM UploadFileTask t WHERE t.photoId = :photoId")
    int deleteByPhotoId(@Param("photoId") Long photoId);
}
