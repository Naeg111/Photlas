package com.photlas.backend.entity;

import com.photlas.backend.dto.PendingOAuthLink;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDateTime;
import java.util.Optional;

/**
 * Spec#163: SNS ログインの結果をアプリに渡すための使い捨てコード。
 * 生の値は持たず、ハッシュだけを保存する。
 */
@Entity
@Table(name = "auth_exchange_codes")
public class AuthExchangeCode {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @JdbcTypeCode(SqlTypes.CHAR)
    @Column(name = "code_hash", nullable = false, unique = true, length = 64)
    private String codeHash;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "code_challenge", nullable = false, length = 43)
    private String codeChallenge;

    /** 連携の確認が必要なときだけ入る。以下の2つも同じ */
    @JdbcTypeCode(SqlTypes.SMALLINT)
    @Column(name = "provider_code")
    private Integer providerCode;

    @Column(name = "provider_user_id")
    private String providerUserId;

    @Column(name = "provider_email")
    private String providerEmail;

    @Column(name = "expires_at", nullable = false)
    private LocalDateTime expiresAt;

    @Column(name = "used_at")
    private LocalDateTime usedAt;

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    protected AuthExchangeCode() {
    }

    public AuthExchangeCode(String codeHash, Long userId, String codeChallenge,
                            LocalDateTime createdAt, LocalDateTime expiresAt) {
        this.codeHash = codeHash;
        this.userId = userId;
        this.codeChallenge = codeChallenge;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
    }

    /**
     * 確認を待っている連携を結びつける。
     * Google・LINE だけが使う。Apple は API の応答で結果を返し、コードを使わないので、
     * リフレッシュトークンは保存せず、表の制約（{@code chk_aec_provider_code}）でも Apple を許していない。
     *
     * @param link 確認を待っている連携
     */
    public void attachPendingLink(PendingOAuthLink link) {
        this.providerCode = link.provider().getCode();
        this.providerUserId = link.providerUserId();
        this.providerEmail = link.email();
    }

    /** 確認を待っている連携。ログインできるコードなら空。 */
    public Optional<PendingOAuthLink> getPendingLink() {
        return Optional.ofNullable(providerCode)
                .map(code -> new PendingOAuthLink(
                        userId, OAuthProvider.fromCode(code), providerUserId, providerEmail));
    }

    public Long getId() {
        return id;
    }

    public Long getUserId() {
        return userId;
    }

    public String getCodeChallenge() {
        return codeChallenge;
    }

    public LocalDateTime getExpiresAt() {
        return expiresAt;
    }
}
