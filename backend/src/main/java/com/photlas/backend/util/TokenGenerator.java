package com.photlas.backend.util;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;

/**
 * 安全なトークン生成ユーティリティ
 * メール認証トークンやパスワードリセットトークンの生成に使用する。
 * 暗号学的に安全な乱数生成器（SecureRandom）で直接バイト列を生成する。
 */
public final class TokenGenerator {

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final int TOKEN_BYTE_LENGTH = 32;
    private static final int SIX_DIGIT_CODE_BOUND = 1_000_000;

    private TokenGenerator() {}

    /**
     * 暗号学的に安全なランダムトークンを生成する
     *
     * @return URLセーフなBase64エンコードされたトークン（43文字）
     */
    public static String generateSecureToken() {
        byte[] bytes = new byte[TOKEN_BYTE_LENGTH];
        SECURE_RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /**
     * Spec#163: 人が手で入力する、数字6桁の確認コードを生成する。
     * 総当たりされやすいので、期限と間違えてよい回数を必ず付けて使うこと。
     *
     * @return 数字6桁（先頭が0のこともある）
     */
    public static String generateSixDigitCode() {
        return String.format(Locale.ROOT, "%06d", SECURE_RANDOM.nextInt(SIX_DIGIT_CODE_BOUND));
    }
}
