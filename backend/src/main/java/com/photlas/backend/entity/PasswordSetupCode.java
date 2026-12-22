package com.photlas.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.LocalDateTime;

/**
 * Spec#163: 初回パスワード設定の前に、本人か確かめるための確認コード（1人1行）。
 * 生の値は持たず、ハッシュだけを保存する。作成と上書きは {@code PasswordSetupCodeRepository#replace} で行う。
 */
@Entity
@Table(name = "password_setup_codes")
public class PasswordSetupCode {

    /** 間違えてよい回数。この回数に達したコードは使えない */
    private static final int MAX_FAILED_ATTEMPTS = 5;

    @Id
    @Column(name = "user_id")
    private Long userId;

    @Column(name = "code_hash", nullable = false, length = 60)
    private String codeHash;

    @Column(name = "failed_attempts", nullable = false)
    private int failedAttempts;

    @Column(name = "expires_at", nullable = false)
    private LocalDateTime expiresAt;

    protected PasswordSetupCode() {
    }

    public String getCodeHash() {
        return codeHash;
    }

    /** 期限内で、間違えた回数が上限に達していなければ true */
    public boolean isUsable(LocalDateTime now) {
        return now.isBefore(expiresAt) && failedAttempts < MAX_FAILED_ATTEMPTS;
    }

    /** 間違えた回数を1つ増やす。 */
    public void recordFailure() {
        failedAttempts++;
    }
}
