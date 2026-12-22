package com.photlas.backend.exception;

/** Spec#163: 使い捨てコードが無効なときの例外（400）。 */
public class InvalidExchangeCodeException extends RuntimeException {

    public InvalidExchangeCodeException(String message) {
        super(message);
    }
}
