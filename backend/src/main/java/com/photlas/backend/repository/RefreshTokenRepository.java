package com.photlas.backend.repository;

import com.photlas.backend.entity.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * Spec#163: 更新用トークンのリポジトリ。
 *
 * <p>まとめて更新するメソッドは、読み込み済みの {@link RefreshToken} には反映されない。
 * 同じトランザクションで続けて読むときは、{@code EntityManager.refresh} で読み直すこと。</p>
 */
public interface RefreshTokenRepository extends JpaRepository<RefreshToken, Long> {

    Optional<RefreshToken> findByTokenHash(String tokenHash);

    /** 1つの端末（系列）のトークンをすべて無効にし、猶予の控えも消す。 */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE RefreshToken t SET t.revokedAt = :now, t.graceCiphertext = null, t.graceIv = null "
            + "WHERE t.familyId = :familyId AND t.revokedAt IS NULL")
    void revokeByFamilyId(@Param("familyId") UUID familyId, @Param("now") LocalDateTime now);

    /** ユーザーのすべての端末のトークンを無効にし、猶予の控えも消す。 */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE RefreshToken t SET t.revokedAt = :now, t.graceCiphertext = null, t.graceIv = null "
            + "WHERE t.userId = :userId AND t.revokedAt IS NULL")
    void revokeByUserId(@Param("userId") Long userId, @Param("now") LocalDateTime now);

    /** 指定した時刻より前に取り替えたトークンの、猶予の控えを消す。 */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE RefreshToken t SET t.graceCiphertext = null, t.graceIv = null "
            + "WHERE t.graceCiphertext IS NOT NULL AND t.usedAt < :usedBefore")
    void clearGraceCopiesUsedBefore(@Param("usedBefore") LocalDateTime usedBefore);

    /** 期限の過ぎたトークンを消す。 */
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM RefreshToken t WHERE t.expiresAt < :now")
    void deleteExpired(@Param("now") LocalDateTime now);
}
