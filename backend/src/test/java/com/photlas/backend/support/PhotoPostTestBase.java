package com.photlas.backend.support;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.entity.AccountSanction;
import com.photlas.backend.entity.Category;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.AccountSanctionRepository;
import com.photlas.backend.repository.CategoryRepository;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.SpotRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.service.S3Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Spec#162 - 投稿・アップロード URL の発行・残り枚数のテストで共通に使う準備 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class PhotoPostTestBase {

    protected static final String CATEGORY_NAME = "自然風景";

    @Autowired
    protected MockMvc mockMvc;
    @Autowired
    protected ObjectMapper objectMapper;
    @Autowired
    protected JdbcTemplate jdbcTemplate;
    @Autowired
    protected UserRepository userRepository;
    @Autowired
    protected PhotoRepository photoRepository;
    @Autowired
    protected SpotRepository spotRepository;
    @Autowired
    protected CategoryRepository categoryRepository;
    @Autowired
    protected AccountSanctionRepository accountSanctionRepository;
    @Autowired
    protected JwtService jwtService;
    @MockBean
    protected S3Service s3Service;

    protected void mockS3() {
        when(s3Service.existsInS3(anyString())).thenReturn(true);
        when(s3Service.generatePresignedUploadUrl(anyString(), anyLong(), anyString(), anyString(),
                nullable(Double.class), nullable(Double.class), nullable(Double.class)))
                .thenReturn(new S3Service.UploadUrlResult("https://s3.example.com/upload", "uploads/1/key.jpg"));
        when(s3Service.deriveThumbnailKey(any())).thenReturn("thumbnails/key.webp");
    }

    protected User createUser(String name, int role) {
        User user = new User();
        user.setUsername(name);
        user.setEmail(name + "@example.com");
        user.setPasswordHash("hashedpassword");
        user.setRole(role);
        return userRepository.saveAndFlush(user);
    }

    protected Category createCategory() {
        Category category = new Category();
        category.setCategoryId(CodeConstants.CATEGORY_NATURE);
        category.setName(CATEGORY_NAME);
        return categoryRepository.saveAndFlush(category);
    }

    protected Spot createSpot(User user) {
        Spot spot = new Spot();
        spot.setLatitude(new BigDecimal("35.658581"));
        spot.setLongitude(new BigDecimal("139.745433"));
        spot.setCreatedByUserId(user.getId());
        return spotRepository.saveAndFlush(spot);
    }

    protected Photo savePhoto(User user, Spot spot, String s3ObjectKey, int moderationStatus) {
        Photo photo = new Photo();
        photo.setS3ObjectKey(s3ObjectKey);
        photo.setShotAt(LocalDateTime.of(2025, 8, 15, 12, 0));
        photo.setUserId(user.getId());
        photo.setSpotId(spot.getSpotId());
        photo.setModerationStatus(moderationStatus);
        return photoRepository.saveAndFlush(photo);
    }

    /** 投稿済みの写真を何枚も作る。 */
    protected void savePhotos(User user, Spot spot, int count, int moderationStatus) {
        for (int i = 0; i < count; i++) {
            savePhoto(user, spot, newKey(user), moderationStatus);
        }
    }

    /** 投稿した時刻は保存時に自動で入るため、あとから SQL で書き換える。 */
    protected void setPostedAt(Photo photo, LocalDateTime postedAt) {
        jdbcTemplate.update("UPDATE photos SET created_at = ? WHERE photo_id = ?", postedAt, photo.getPhotoId());
    }

    protected void suspendUntil(User user, LocalDateTime until) {
        AccountSanction sanction = new AccountSanction();
        sanction.setUserId(user.getId());
        sanction.setSanctionType(CodeConstants.SANCTION_TEMPORARY_SUSPENSION);
        sanction.setReason("テスト");
        sanction.setSuspendedUntil(until);
        accountSanctionRepository.saveAndFlush(sanction);
    }

    protected static String newKey(User user) {
        return "uploads/" + user.getId() + "/" + UUID.randomUUID() + ".jpg";
    }

    protected String bearer(User user) {
        return "Bearer " + jwtService.generateToken(user.getEmail());
    }

    protected Map<String, Object> postRequest(String s3ObjectKey) {
        Map<String, Object> request = new HashMap<>();
        request.put("s3ObjectKey", s3ObjectKey);
        request.put("takenAt", "2025-11-11T14:30:00");
        request.put("latitude", 35.658581);
        request.put("longitude", 139.745433);
        request.put("categories", List.of(CATEGORY_NAME));
        return request;
    }

    protected ResultActions postPhoto(User user, Map<String, Object> request) throws Exception {
        return mockMvc.perform(post("/api/v1/photos")
                .header("Authorization", bearer(user))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(request)));
    }

    protected ResultActions requestUploadUrl(User user, String extension) throws Exception {
        return mockMvc.perform(post("/api/v1/photos/upload-url")
                .header("Authorization", bearer(user))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(
                        Map.of("extension", extension, "contentType", "image/jpeg"))));
    }
}
