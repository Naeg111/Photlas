package com.photlas.backend.repository;

import com.photlas.backend.entity.CodeConstants;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Spec#162 - 写真の審査の記録を写真ごとに1行にするマイグレーション（V50）のテスト */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class PhotoModerationDetailMigrationTest {

    private static final String MIGRATION = "db/migration/V50__make_photo_moderation_details_unique.sql";

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private Long insertDetail(int targetType, long targetId) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO moderation_details (target_type, target_id, source) VALUES (?, ?, ?) RETURNING id",
                Long.class, targetType, targetId, CodeConstants.MODERATION_SOURCE_AI_SCAN);
    }

    @Test
    @DisplayName("Spec#162 - 同じ写真の記録は、いちばん新しい行だけが残る。プロフィール画像の記録は何行でも残る")
    void testMigration_KeepsNewestPhotoDetail() throws Exception {
        // 適用済みの状態から、重複がありうる適用前の状態に戻してから流し直す（テストの終わりに元に戻る）
        jdbcTemplate.execute("DROP INDEX uq_moderation_details_photo");
        insertDetail(CodeConstants.TARGET_TYPE_PHOTO, 1L);
        insertDetail(CodeConstants.TARGET_TYPE_PHOTO, 1L);
        Long newest = insertDetail(CodeConstants.TARGET_TYPE_PHOTO, 1L);
        Long another = insertDetail(CodeConstants.TARGET_TYPE_PHOTO, 2L);
        Long profile1 = insertDetail(CodeConstants.TARGET_TYPE_PROFILE, 1L);
        Long profile2 = insertDetail(CodeConstants.TARGET_TYPE_PROFILE, 1L);

        jdbcTemplate.execute(new ClassPathResource(MIGRATION).getContentAsString(StandardCharsets.UTF_8));

        List<Long> remaining = jdbcTemplate.queryForList("SELECT id FROM moderation_details", Long.class);
        assertThat(remaining).containsExactlyInAnyOrder(newest, another, profile1, profile2);
        assertThatThrownBy(() -> insertDetail(CodeConstants.TARGET_TYPE_PHOTO, 1L))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
