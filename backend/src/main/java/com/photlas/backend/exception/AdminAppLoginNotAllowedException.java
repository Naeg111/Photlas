package com.photlas.backend.exception;

/** Spec#163: 管理者がアプリからログインしようとしたときの例外（403）。 */
public class AdminAppLoginNotAllowedException extends RuntimeException {

    public AdminAppLoginNotAllowedException(String message) {
        super(message);
    }
}
