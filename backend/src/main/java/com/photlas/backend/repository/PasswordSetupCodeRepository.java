package com.photlas.backend.repository;

import com.photlas.backend.entity.PasswordSetupCode;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

/** Spec#163: 初回パスワード設定の確認コードのリポジトリ。 */
public interface PasswordSetupCodeRepository extends JpaRepository<PasswordSetupCode, Long> {

    /**
     * 確認コードを保存する。前のコードがあれば上書きし、間違えた回数も0に戻す。
     * 同時に2回送られても失敗しないよう、1つの SQL で行う。
     */
    @Transactional
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = """
            INSERT INTO password_setup_codes (user_id, code_hash, failed_attempts, expires_at)
            VALUES (:userId, :codeHash, 0, :expiresAt)
            ON CONFLICT (user_id) DO UPDATE
            SET code_hash = EXCLUDED.code_hash, failed_attempts = 0, expires_at = EXCLUDED.expires_at
            """, nativeQuery = true)
    void replace(@Param("userId") Long userId, @Param("codeHash") String codeHash,
                 @Param("expiresAt") LocalDateTime expiresAt);

    /** 送れなかった確認コードを消す。その間に送り直した新しいコードは消さないよう、ハッシュも比べる。 */
    @Transactional
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("DELETE FROM PasswordSetupCode c WHERE c.userId = :userId AND c.codeHash = :codeHash")
    void deleteUnsent(@Param("userId") Long userId, @Param("codeHash") String codeHash);

    /** 期限の過ぎた確認コードを消す。 */
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM PasswordSetupCode c WHERE c.expiresAt < :now")
    void deleteExpired(@Param("now") LocalDateTime now);
}
