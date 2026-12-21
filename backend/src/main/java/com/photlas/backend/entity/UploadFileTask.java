package com.photlas.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.LocalDateTime;

/**
 * Spec#162: アップロードしたファイルを、あとから S3 で動かす予約。終わった予約の行は消す。
 */
@Entity
@Table(name = "upload_file_tasks")
public class UploadFileTask {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id")
    private Long id;

    /** アップロードしたときのキー（{@code quarantined/} は付かない） */
    @Column(name = "s3_object_key", nullable = false, unique = true, length = 255)
    private String s3ObjectKey;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 写真のファイルなら、その写真の ID。投稿されなかったファイルとプロフィール画像は null */
    @Column(name = "photo_id")
    private Long photoId;

    /** {@code CodeConstants.UPLOAD_FILE_TASK_*} */
    @Column(name = "task_type", nullable = false)
    private Integer taskType;

    /** ファイルを置いた時刻か、それより後の時刻 */
    @Column(name = "uploaded_at", nullable = false)
    private LocalDateTime uploadedAt;

    /** 元の画像を移し終えたか（true のあいだは、サムネイルができるのを待っている） */
    @Column(name = "is_original_moved", nullable = false)
    private boolean originalMoved = false;

    protected UploadFileTask() {
    }

    public UploadFileTask(int taskType, String s3ObjectKey, Long userId, LocalDateTime uploadedAt) {
        this.taskType = taskType;
        this.s3ObjectKey = s3ObjectKey;
        this.userId = userId;
        this.uploadedAt = uploadedAt;
    }

    public Long getId() {
        return id;
    }

    public String getS3ObjectKey() {
        return s3ObjectKey;
    }

    public Long getUserId() {
        return userId;
    }

    public Long getPhotoId() {
        return photoId;
    }

    public void setPhotoId(Long photoId) {
        this.photoId = photoId;
    }

    public Integer getTaskType() {
        return taskType;
    }

    public LocalDateTime getUploadedAt() {
        return uploadedAt;
    }

    public boolean isOriginalMoved() {
        return originalMoved;
    }

    public void setOriginalMoved(boolean originalMoved) {
        this.originalMoved = originalMoved;
    }
}
