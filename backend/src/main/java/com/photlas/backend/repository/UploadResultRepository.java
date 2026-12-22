package com.photlas.backend.repository;

import com.photlas.backend.entity.UploadResult;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;

/** Spec#162: アップロードしたファイルの処理の結果のリポジトリ */
public interface UploadResultRepository extends JpaRepository<UploadResult, String> {

    List<UploadResult> findByUserId(Long userId);

    /** 指定したキーに、指定した審査の結果が届いているかを DB に問い合わせる。 */
    boolean existsByS3ObjectKeyAndModerationStatus(String s3ObjectKey, Integer moderationStatus);

    /**
     * 写真かプロフィール画像の保存がすでに済んでいるのに、当てはめられずに残っている結果のキーを返す。
     */
    @Query(value = """
            SELECT r.s3_object_key FROM upload_results r
            WHERE EXISTS (SELECT 1 FROM photos p
                          WHERE p.s3_object_key IN (r.s3_object_key, 'quarantined/' || r.s3_object_key))
               OR EXISTS (SELECT 1 FROM users u
                          WHERE u.id = r.user_id AND u.profile_image_s3_key = r.s3_object_key)
            """, nativeQuery = true)
    List<String> findKeysAlreadySaved();

    /** 保存されないまま古くなった結果を消す。「隔離」は消さない。 */
    @Modifying
    @Query("DELETE FROM UploadResult r WHERE r.createdAt < :threshold"
            + " AND (r.moderationStatus IS NULL OR r.moderationStatus <> :quarantinedStatus)")
    int deleteExpired(@Param("threshold") LocalDateTime threshold,
                      @Param("quarantinedStatus") Integer quarantinedStatus);
}
