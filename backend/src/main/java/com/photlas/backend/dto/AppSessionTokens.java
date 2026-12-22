package com.photlas.backend.dto;

/**
 * Spec#163: アプリのログインで渡す2つのトークン。
 *
 * @param token        通行証（JWT）
 * @param refreshToken 更新用トークン（生の値）。アプリのネイティブ側だけが保存する
 */
public record AppSessionTokens(String token, String refreshToken) {

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "AppSessionTokens[masked]";
    }
}
