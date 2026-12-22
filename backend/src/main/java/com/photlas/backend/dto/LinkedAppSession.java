package com.photlas.backend.dto;

/**
 * Spec#163: アプリから SNS の連携を確認したときの結果。
 *
 * @param email  連携したユーザーのメールアドレス
 * @param tokens 通行証と更新用トークン
 */
public record LinkedAppSession(String email, AppSessionTokens tokens) {

    /** ログに書かれても個人情報が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "LinkedAppSession[masked]";
    }
}
