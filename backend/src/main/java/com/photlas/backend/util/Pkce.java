package com.photlas.backend.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.regex.Pattern;

/**
 * PKCE（ログインを始めた本人だけが、コードを通行証に取り替えられる仕組み。RFC 7636）の計算。
 */
public final class Pkce {

    /** SHA-256 の32バイトを BASE64URL にした43文字 */
    private static final Pattern CHALLENGE_PATTERN = Pattern.compile("[A-Za-z0-9_-]{43}");

    private Pkce() {}

    /**
     * code_challenge として正しい形かどうか。
     *
     * @param codeChallenge 確かめる値（null でもよい）
     * @return BASE64URL の43文字なら true
     */
    public static boolean isValidChallenge(String codeChallenge) {
        return codeChallenge != null && CHALLENGE_PATTERN.matcher(codeChallenge).matches();
    }

    /**
     * code_verifier が、ログインの開始時に受け取った code_challenge の元の値かどうか。
     *
     * @param codeVerifier  アプリだけが持つ値
     * @param codeChallenge ログインの開始時に受け取った値
     * @return 元の値なら true
     */
    public static boolean matches(String codeVerifier, String codeChallenge) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(codeVerifier.getBytes(StandardCharsets.US_ASCII));
            byte[] expected = Base64.getUrlEncoder().withoutPadding().encode(digest);
            return MessageDigest.isEqual(expected, codeChallenge.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 ダイジェスト計算に失敗", e);
        }
    }
}
