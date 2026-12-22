package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.UploadResult;

import java.util.List;

/**
 * Spec#162: 1つのファイルの審査の結果。
 *
 * @param status          公開（1002）か隔離（1003）
 * @param confidenceScore AI の信頼度（通報による隔離では null）
 * @param detectedLabels  AI が見つけたラベル（カンマ区切り。なければ null）
 */
public record ModerationResult(Integer status, Double confidenceScore, String detectedLabels) {

    /** DB に残すラベルの長さの上限。ふつうは数百文字に収まる。 */
    private static final int MAX_LABELS_LENGTH = 5000;

    /**
     * AI の審査の結果を作る。
     *
     * @throws IllegalArgumentException 状態が公開・隔離のどちらでもない場合
     */
    public static ModerationResult fromAi(Integer status, Double confidenceScore, List<String> labels) {
        if (!Integer.valueOf(CodeConstants.MODERATION_STATUS_PUBLISHED).equals(status)
                && !Integer.valueOf(CodeConstants.MODERATION_STATUS_QUARANTINED).equals(status)) {
            throw new IllegalArgumentException("審査の結果の状態が不正です: " + status);
        }
        return new ModerationResult(status, confidenceScore, joinLabels(labels));
    }

    /** 通報による隔離の結果を作る。 */
    public static ModerationResult quarantinedByReport() {
        return new ModerationResult(CodeConstants.MODERATION_STATUS_QUARANTINED, null, null);
    }

    static ModerationResult from(UploadResult stored) {
        return new ModerationResult(
                stored.getModerationStatus(), stored.getAiConfidenceScore(), stored.getDetectedLabels());
    }

    public boolean isQuarantined() {
        return Integer.valueOf(CodeConstants.MODERATION_STATUS_QUARANTINED).equals(status);
    }

    private static String joinLabels(List<String> labels) {
        if (labels == null || labels.isEmpty()) {
            return null;
        }
        String joined = String.join(",", labels);
        return joined.length() > MAX_LABELS_LENGTH ? joined.substring(0, MAX_LABELS_LENGTH) : joined;
    }
}
