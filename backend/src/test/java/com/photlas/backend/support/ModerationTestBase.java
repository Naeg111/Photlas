package com.photlas.backend.support;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.service.ModerationNotificationService;
import com.photlas.backend.service.S3Service;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Spec#162 - 審査の結果の受け取りと、隔離のファイルの移動のテストで共通に使う準備。
 * DB の確定のあとに動く処理（ファイルの移動・メール）も確かめるため {@code @Transactional} を付けず、
 * 作ったデータはあとで片付ける。
 */
@Import(ModerationTestBase.ClockTestConfig.class)
public abstract class ModerationTestBase extends PhotoPostTestBase {

    protected static final int PUBLISHED = CodeConstants.MODERATION_STATUS_PUBLISHED;
    protected static final int QUARANTINED = CodeConstants.MODERATION_STATUS_QUARANTINED;
    protected static final int PENDING = CodeConstants.MODERATION_STATUS_PENDING_REVIEW;
    protected static final int REMOVED = CodeConstants.MODERATION_STATUS_REMOVED;
    protected static final String LQIP = "data:image/webp;base64,UklGRiQAAABXRUJQ";

    private static final String API_KEY = "test-moderation-api-key";

    @TestConfiguration
    static class ClockTestConfig {
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock(Instant.now());
        }
    }

    @Autowired
    protected MutableClock clock;
    @MockBean
    protected ModerationNotificationService notificationService;

    /** S3 の代わり。キーと、置いた時刻を持つ。 */
    protected final Map<String, Instant> s3Objects = new ConcurrentHashMap<>();

    protected User user;
    protected Spot spot;

    @BeforeEach
    void setUpModeration() {
        clock.reset();
        s3Objects.clear();
        mockS3();
        fakeS3Objects();
        createCategory();
        user = createUser("moderated", CodeConstants.ROLE_USER);
        spot = createSpot(user);
    }

    @AfterEach
    void cleanUpModeration() {
        jdbcTemplate.update("DELETE FROM moderation_details");
        jdbcTemplate.update("DELETE FROM reports");
        jdbcTemplate.update("DELETE FROM photo_categories");
        jdbcTemplate.update("DELETE FROM photos");
        jdbcTemplate.update("DELETE FROM spots");
        jdbcTemplate.update("DELETE FROM users");
        jdbcTemplate.update("DELETE FROM categories");
    }

    private void fakeS3Objects() {
        when(s3Service.deriveThumbnailKey(anyString())).thenAnswer(call -> thumbnailOf(call.getArgument(0)));
        when(s3Service.generatePresignedUploadUrl(anyString(), anyLong(), anyString(), anyString()))
                .thenReturn(new S3Service.UploadUrlResult("https://s3.example.com/upload", "profile-images/1/key.jpg"));
        when(s3Service.existsInS3(anyString()))
                .thenAnswer(call -> s3Objects.containsKey(call.<String>getArgument(0)));
        when(s3Service.findLastModified(anyString()))
                .thenAnswer(call -> Optional.ofNullable(s3Objects.get(call.<String>getArgument(0))));
        when(s3Service.moveIfExists(anyString(), anyString()))
                .thenAnswer(call -> moveObject(call.getArgument(0), call.getArgument(1)));
        doAnswer(call -> {
            if (!moveObject(call.getArgument(0), call.getArgument(1))) {
                throw new IllegalStateException("S3 にファイルがない: " + call.getArgument(0));
            }
            return null;
        }).when(s3Service).moveS3Object(anyString(), anyString());
        doAnswer(call -> s3Objects.remove(call.<String>getArgument(0)))
                .when(s3Service).deleteS3Object(anyString());
    }

    private boolean moveObject(String sourceKey, String destinationKey) {
        if (s3Objects.remove(sourceKey) == null) {
            return false;
        }
        s3Objects.put(destinationKey, clock.instant());
        return true;
    }

    /** 写真をアップロードした状態にする（サムネイルはまだない）。 */
    protected String uploadPhoto() {
        String key = newKey(user);
        s3Objects.put(key, clock.instant());
        return key;
    }

    /** プロフィール画像をアップロードした状態にする。 */
    protected String uploadProfileImage() {
        String key = "profile-images/" + user.getId() + "/" + UUID.randomUUID() + ".jpg";
        s3Objects.put(key, clock.instant());
        return key;
    }

    protected static String thumbnailOf(String key) {
        return "thumbnails/" + key.substring(0, key.lastIndexOf('.')) + ".webp";
    }

    protected ResultActions sendModeration(String s3ObjectKey, Object status) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("s3_object_key", s3ObjectKey);
        body.put("status", status);
        body.put("confidence_score", 90.5);
        body.put("detected_labels", List.of("Violence", "Weapons"));
        return sendInternal("/api/v1/internal/moderation/callback", body);
    }

    protected ResultActions sendLqip(String s3ObjectKey, String lqipDataUrl) throws Exception {
        return sendInternal("/api/v1/internal/photos/lqip",
                Map.of("s3_object_key", s3ObjectKey, "lqip_data_url", lqipDataUrl));
    }

    private ResultActions sendInternal(String path, Map<String, Object> body) throws Exception {
        return mockMvc.perform(post(path)
                .header("X-API-Key", API_KEY)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(body)));
    }

    protected Photo reload(Photo photo) {
        return photoRepository.findById(photo.getPhotoId()).orElseThrow();
    }

    protected Photo findPostedPhoto(String s3ObjectKey) {
        return photoRepository.findByS3ObjectKey(s3ObjectKey).orElseThrow();
    }

    protected User reloadUser() {
        return userRepository.findById(user.getId()).orElseThrow();
    }

    protected int countDetails(int targetType, Long targetId) {
        return jdbcTemplate.queryForObject(
                "SELECT count(*) FROM moderation_details WHERE target_type = ? AND target_id = ?",
                Integer.class, targetType, targetId);
    }

    protected int countPhotoDetails(Photo photo) {
        return countDetails(CodeConstants.TARGET_TYPE_PHOTO, photo.getPhotoId());
    }

    protected int countStoredResults(String s3ObjectKey) {
        return jdbcTemplate.queryForObject(
                "SELECT count(*) FROM upload_results WHERE s3_object_key = ?", Integer.class, s3ObjectKey);
    }

    protected int countFileTasks(String s3ObjectKey) {
        return jdbcTemplate.queryForObject(
                "SELECT count(*) FROM upload_file_tasks WHERE s3_object_key = ?", Integer.class, s3ObjectKey);
    }
}
