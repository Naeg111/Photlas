package com.photlas.backend.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Spec#163: authorization code と引き換えに Apple から受け取るトークン。
 *
 * @param refreshToken 退会のときの失効に使うトークン
 * @param idToken      コードの持ち主の情報の入ったトークン
 */
public record AppleTokens(
        @JsonProperty("refresh_token") String refreshToken,
        @JsonProperty("id_token") String idToken) {

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "AppleTokens[masked]";
    }
}
