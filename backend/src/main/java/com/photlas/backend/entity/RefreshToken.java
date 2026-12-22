package com.photlas.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDateTime;
import java.util.UUID;

/**
 * Spec#163: アプリのログインを保つための更新用トークン。
 * 生の値は持たず、ハッシュだけを保存する。使うたびに新しい行に取り替える。
 */
@Entity
@Table(name = "refresh_tokens")
public class RefreshToken {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @JdbcTypeCode(SqlTypes.CHAR)
    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 1回のログイン（端末）ごとの系列の ID。取り替えても変わらない */
    @Column(name = "family_id", nullable = false)
    private UUID familyId;

    @Column(name = "expires_at", nullable = false)
    private LocalDateTime expiresAt;

    /** 取り替えに使った時刻。まだ使っていなければ null */
    @Column(name = "used_at")
    private LocalDateTime usedAt;

    @Column(name = "revoked_at")
    private LocalDateTime revokedAt;

    /** 取り替えで出した次のトークンを暗号化した控え。猶予の間だけ使う */
    @Column(name = "grace_ciphertext")
    private byte[] graceCiphertext;

    @Column(name = "grace_iv")
    private byte[] graceIv;

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    protected RefreshToken() {
    }

    public RefreshToken(String tokenHash, Long userId, UUID familyId, LocalDateTime createdAt, LocalDateTime expiresAt) {
        this.tokenHash = tokenHash;
        this.userId = userId;
        this.familyId = familyId;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
    }

    /**
     * 使用済みにし、次のトークンの控えを持たせる。
     *
     * @param now             使った時刻
     * @param graceCiphertext 次のトークンを暗号化した値
     * @param graceIv         暗号化に使った IV
     */
    public void markUsed(LocalDateTime now, byte[] graceCiphertext, byte[] graceIv) {
        this.usedAt = now;
        this.graceCiphertext = graceCiphertext;
        this.graceIv = graceIv;
    }

    /** 無効にされておらず、期限内かどうか。使用済みかどうかは見ない。 */
    public boolean isAlive(LocalDateTime now) {
        return revokedAt == null && expiresAt.isAfter(now);
    }

    public Long getUserId() {
        return userId;
    }

    public UUID getFamilyId() {
        return familyId;
    }

    public LocalDateTime getUsedAt() {
        return usedAt;
    }

    public byte[] getGraceCiphertext() {
        return graceCiphertext;
    }

    public byte[] getGraceIv() {
        return graceIv;
    }
}
