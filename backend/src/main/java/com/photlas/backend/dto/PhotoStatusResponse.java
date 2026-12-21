package com.photlas.backend.dto;

/**
 * Spec#162: 審査の状態をまとめて返す API（{@code GET /api/v1/photos/statuses}）の、写真1枚分。
 *
 * @param photoId          写真の ID
 * @param moderationStatus 審査の状態のコード（{@code CodeConstants.MODERATION_STATUS_*}）
 */
public record PhotoStatusResponse(Long photoId, Integer moderationStatus) {
}
