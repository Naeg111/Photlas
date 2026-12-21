package com.photlas.backend.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

/**
 * Spec#162: 審査の Lambda から届く結果。
 *
 * @param s3ObjectKey     審査したファイルのキー
 * @param status          公開（1002）か隔離（1003）
 * @param confidenceScore AI の信頼度
 * @param detectedLabels  AI が見つけたラベル（なければ null）
 */
public record ModerationCallbackRequest(
        @JsonProperty("s3_object_key") String s3ObjectKey,
        @JsonProperty("status") Integer status,
        @JsonProperty("confidence_score") Double confidenceScore,
        @JsonProperty("detected_labels") List<String> detectedLabels
) {
}
