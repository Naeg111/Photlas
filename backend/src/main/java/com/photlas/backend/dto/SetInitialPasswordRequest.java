package com.photlas.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Spec#81 Phase 4h - OAuth のみユーザーの初回パスワード設定リクエスト。
 *
 * <p>{@code POST /api/v1/auth/oauth2/set-password} へ送信する。
 */
public class SetInitialPasswordRequest {

    @NotBlank(message = "パスワードは必須です")
    @Size(min = 8, max = 20, message = "パスワードは 8 文字以上 20 文字以内で入力してください")
    // Spec#163: 要件はほかのパスワード設定（UpdatePasswordRequest など）とそろえる
    @Pattern(
        regexp = "^(?=.*[0-9])(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9]+$",
        message = "パスワードは数字・小文字・大文字をそれぞれ1文字以上含め、記号は使用できません"
    )
    private String password;

    /** Spec#163: メールに届いた確認コード */
    @NotBlank(message = "確認コードは必須です")
    @Pattern(regexp = "^[0-9]{6}$", message = "確認コードは数字6桁で入力してください")
    private String code;

    public SetInitialPasswordRequest() {}

    public SetInitialPasswordRequest(String password, String code) {
        this.password = password;
        this.code = code;
    }

    public String getPassword() { return password; }
    public void setPassword(String password) { this.password = password; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
}
