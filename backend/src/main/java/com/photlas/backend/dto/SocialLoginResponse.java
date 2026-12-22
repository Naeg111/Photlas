package com.photlas.backend.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.photlas.backend.entity.OAuthProvider;

/**
 * Spec#163: SNS ログインの結果。ログインできたときは通行証、連携の確認が必要なときは確認用トークンが入る。
 *
 * @param token                    通行証（JWT）
 * @param refreshToken             更新用トークン。アプリのときだけ入る
 * @param linkConfirmationRequired 既存アカウントとの連携の確認が必要かどうか
 * @param linkConfirmationToken    連携の確認用トークン
 * @param provider                 連携するプロバイダー
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SocialLoginResponse(
        String token,
        String refreshToken,
        boolean linkConfirmationRequired,
        String linkConfirmationToken,
        OAuthProvider provider) {

    /** アプリでログインできたとき。 */
    public static SocialLoginResponse loggedInFromApp(AppSessionTokens tokens) {
        return new SocialLoginResponse(tokens.token(), tokens.refreshToken(), false, null, null);
    }

    /** Web でログインできたとき。 */
    public static SocialLoginResponse loggedInFromWeb(String token) {
        return new SocialLoginResponse(token, null, false, null, null);
    }

    /** 既存アカウントとの連携の確認が必要なとき。 */
    public static SocialLoginResponse linkRequired(String linkConfirmationToken, OAuthProvider provider) {
        return new SocialLoginResponse(null, null, true, linkConfirmationToken, provider);
    }

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "SocialLoginResponse[masked]";
    }
}
