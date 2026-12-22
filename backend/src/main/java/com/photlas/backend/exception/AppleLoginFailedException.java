package com.photlas.backend.exception;

/** Spec#163: Sign in with Apple の本人確認ができなかったときの例外（401）。 */
public class AppleLoginFailedException extends RuntimeException {

    public AppleLoginFailedException(String message) {
        super(message);
    }

    public AppleLoginFailedException(String message, Throwable cause) {
        super(message, cause);
    }
}
