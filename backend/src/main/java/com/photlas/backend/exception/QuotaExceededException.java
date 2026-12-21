package com.photlas.backend.exception;

import java.util.Objects;

/**
 * Spec#162: 24時間の上限（投稿・AI 解析・アップロード URL の発行）に達したときに投げる例外。
 * {@code GlobalExceptionHandler} が 429 と {@code Retry-After} に変える。
 */
public class QuotaExceededException extends RuntimeException {

    private final String code;
    private final long retryAfterSeconds;

    /**
     * @param code              エラーコード（{@link ErrorCodes}）
     * @param retryAfterSeconds 次に1枠が空くまでの秒数
     */
    public QuotaExceededException(String code, long retryAfterSeconds) {
        super("24時間の上限に達しました");
        this.code = Objects.requireNonNull(code, "code");
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public String getCode() {
        return code;
    }

    public long getRetryAfterSeconds() {
        return retryAfterSeconds;
    }
}
