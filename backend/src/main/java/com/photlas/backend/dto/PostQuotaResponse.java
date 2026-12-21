package com.photlas.backend.dto;

/**
 * Spec#162: 残り枚数 API（{@code GET /api/v1/users/me/post-quota}）のレスポンス。数はどれも直近24時間のもの。
 *
 * @param retryAfterSeconds 残りが0の上限があるとき、また投稿できるようになるまでの秒数
 *                          （0の上限のうち、いちばん長いもの）。残りが0の上限がなければ {@code null}
 */
public record PostQuotaResponse(
        int postLimit,
        int postsUsed,
        int postsRemaining,
        int analyzeLimit,
        int analyzesUsed,
        int analyzesRemaining,
        int uploadUrlLimit,
        int uploadUrlsUsed,
        int uploadUrlsRemaining,
        Long retryAfterSeconds
) {
}
