package com.photlas.backend.exception;

/** Spec#163: 更新用トークンが無効なときの例外（401）。 */
public class InvalidRefreshTokenException extends RuntimeException {

    public InvalidRefreshTokenException(String message) {
        super(message);
    }
}
