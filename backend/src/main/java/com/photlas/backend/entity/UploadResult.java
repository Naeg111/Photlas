package com.photlas.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.LocalDateTime;

/**
 * Spec#162: アップロードしたファイルの処理の結果（審査の結果・プレビュー画像）。
 * 写真やプロフィール画像の保存より先に届いたときに取っておき、保存のときに当てはめて消す。
 * 「隔離」の結果は、同じファイルの投稿・設定を断り続けるために残す。
 */
@Entity
@Table(name = "upload_results")
public class UploadResult {

    @Id
    @Column(name = "s3_object_key", length = 255)
    private String s3ObjectKey;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 審査の結果（公開・隔離）。プレビュー画像だけが届いているときは null */
    @Column(name = "moderation_status")
    private Integer moderationStatus;

    @Column(name = "ai_confidence_score")
    private Double aiConfidenceScore;

    @Column(name = "detected_labels")
    private String detectedLabels;

    @Column(name = "lqip_data_url", columnDefinition = "TEXT")
    private String lqipDataUrl;

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    protected UploadResult() {
    }

    public UploadResult(String s3ObjectKey, Long userId, LocalDateTime createdAt) {
        this.s3ObjectKey = s3ObjectKey;
        this.userId = userId;
        this.createdAt = createdAt;
    }

    public boolean isQuarantined() {
        return Integer.valueOf(CodeConstants.MODERATION_STATUS_QUARANTINED).equals(moderationStatus);
    }

    public String getS3ObjectKey() {
        return s3ObjectKey;
    }

    public Long getUserId() {
        return userId;
    }

    public Integer getModerationStatus() {
        return moderationStatus;
    }

    public void setModerationStatus(Integer moderationStatus) {
        this.moderationStatus = moderationStatus;
    }

    public Double getAiConfidenceScore() {
        return aiConfidenceScore;
    }

    public void setAiConfidenceScore(Double aiConfidenceScore) {
        this.aiConfidenceScore = aiConfidenceScore;
    }

    public String getDetectedLabels() {
        return detectedLabels;
    }

    public void setDetectedLabels(String detectedLabels) {
        this.detectedLabels = detectedLabels;
    }

    public String getLqipDataUrl() {
        return lqipDataUrl;
    }

    public void setLqipDataUrl(String lqipDataUrl) {
        this.lqipDataUrl = lqipDataUrl;
    }
}
