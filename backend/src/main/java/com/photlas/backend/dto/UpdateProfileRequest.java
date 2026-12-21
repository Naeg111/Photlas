package com.photlas.backend.dto;

import com.photlas.backend.validation.ValidUsername;

/**
 * Spec#98: username バリデーション強化 - @ValidUsername で統一（@NotNull/@Size を削除）
 * Spec#162: 画像のキーは受け付けない（送られても無視する）。画像の登録は、持ち主と審査の結果を確かめる
 * {@code PUT /api/v1/users/me/profile-image} だけにする。
 */
public class UpdateProfileRequest {
    @ValidUsername
    private String username;

    public UpdateProfileRequest() {}

    public UpdateProfileRequest(String username) {
        this.username = username;
    }

    // Getters and Setters
    public String getUsername() {
        return username;
    }

    public void setUsername(String username) {
        this.username = username;
    }
}
