package com.photlas.backend.exception;

/** Spec#163: 1分あたりのレート制限を、フィルターの後の処理で超えたときの例外（429）。 */
public class RateLimitExceededException extends RuntimeException {

    public RateLimitExceededException(String message) {
        super(message);
    }
}
