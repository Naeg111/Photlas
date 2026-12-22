package com.photlas.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Spec#163: 通行証の取り直しとログアウトのリクエスト。
 *
 * @param refreshToken 更新用トークン
 */
public record RefreshTokenRequest(@NotBlank @Size(max = 100) String refreshToken) {

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "RefreshTokenRequest[masked]";
    }
}
