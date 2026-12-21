package com.photlas.backend.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Spec#162: 内部用の API（{@code /api/v1/internal/**}。Lambda からの呼び出し）の鍵が正しいかを確かめる。
 * API の受け取り口とレート制限で判断がずれないよう、どちらもここで確かめる。
 */
@Component
public class InternalApiKeyVerifier {

    /** 鍵を送るヘッダー */
    public static final String API_KEY_HEADER = "X-API-Key";

    private final byte[] validApiKey;

    public InternalApiKeyVerifier(@Value("${moderation.api-key:test-moderation-api-key}") String validApiKey) {
        this.validApiKey = validApiKey.getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 鍵が正しいかを返す。鍵の設定を忘れて空になっているときは、どの鍵も正しいと認めない。
     *
     * @param apiKey 送られてきた鍵（なければ null）
     */
    public boolean isValid(String apiKey) {
        if (apiKey == null || validApiKey.length == 0) {
            return false;
        }
        // 応答の時間の差から鍵を推測されないよう、一致した文字数で時間が変わらない比べ方をする
        return MessageDigest.isEqual(validApiKey, apiKey.getBytes(StandardCharsets.UTF_8));
    }
}
