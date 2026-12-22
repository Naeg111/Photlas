package com.photlas.backend.dto;

import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.util.OAuthTokenEncryptor;

/**
 * Spec#163: 本人の確認を待っている、既存アカウントと SNS の連携。
 *
 * @param userId         連携先のユーザー ID
 * @param provider       プロバイダー
 * @param providerUserId プロバイダー側のユーザー ID
 * @param email          プロバイダーから取得したメールアドレス
 * @param refreshToken   暗号化したリフレッシュトークン（Apple だけ。ほかは null）
 */
public record PendingOAuthLink(
        Long userId,
        OAuthProvider provider,
        String providerUserId,
        String email,
        OAuthTokenEncryptor.Encrypted refreshToken) {

    public PendingOAuthLink(Long userId, OAuthProvider provider, String providerUserId, String email) {
        this(userId, provider, providerUserId, email, null);
    }

    /** ログに書かれても個人情報が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "PendingOAuthLink[masked]";
    }
}
