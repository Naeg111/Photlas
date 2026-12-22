package com.photlas.backend.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * トークンを DB に保存するためのハッシュを作るユーティリティ。
 * トークンは十分に長い乱数なので、パスワードと違い、計算の速い SHA-256 で足りる。
 */
public final class TokenHasher {

    private TokenHasher() {}

    /**
     * SHA-256 ハッシュを hex 64 文字で返す。
     *
     * @param token 生のトークン
     * @return ハッシュ（hex 64 文字）
     */
    public static String sha256Hex(String token) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 ダイジェスト計算に失敗", e);
        }
    }
}
