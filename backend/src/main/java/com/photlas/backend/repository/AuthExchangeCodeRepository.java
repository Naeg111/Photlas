package com.photlas.backend.repository;

import com.photlas.backend.entity.AuthExchangeCode;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Optional;

/** Spec#163: 使い捨てコードのリポジトリ。 */
public interface AuthExchangeCodeRepository extends JpaRepository<AuthExchangeCode, Long> {

    Optional<AuthExchangeCode> findByCodeHash(String codeHash);

    /**
     * まだ使われていなければ、使用済みにする。同時に2回送られても、1回だけが成功する。
     *
     * @return 使用済みにできたら 1、すでに使われていたら 0
     */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE AuthExchangeCode c SET c.usedAt = :now WHERE c.id = :id AND c.usedAt IS NULL")
    int markUsed(@Param("id") Long id, @Param("now") LocalDateTime now);

    /** 期限の過ぎたコードを消す。 */
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM AuthExchangeCode c WHERE c.expiresAt < :now")
    void deleteExpired(@Param("now") LocalDateTime now);
}
