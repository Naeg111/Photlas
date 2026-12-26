package com.photlas.backend.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.entity.Category;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.repository.CategoryRepository;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.service.S3Service;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#165: 投稿 API の撮影場所の出どころ（locationSource）と信頼度（locationConfidence）のテスト
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
public class PhotoControllerLocationSourceTest {

    private static final String ENDPOINT_PHOTOS = "/api/v1/photos";
    private static final String TEST_EMAIL = "location-source@example.com";
    private static final String CATEGORY_NAME = "自然風景";
    private static final String S3_FILE_NAME = "00000000-0000-0000-0000-000000000165.jpg";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private PhotoRepository photoRepository;

    @Autowired
    private CategoryRepository categoryRepository;

    @Autowired
    private JwtService jwtService;

    @MockBean
    private S3Service s3Service;

    private String token;
    private String s3ObjectKey;

    @BeforeEach
    void setUp() {
        User user = new User();
        user.setUsername("locsource");
        user.setEmail(TEST_EMAIL);
        user.setPasswordHash("hashedpassword");
        user.setRole(CodeConstants.ROLE_USER);
        userRepository.save(user);
        token = jwtService.generateToken(TEST_EMAIL);
        s3ObjectKey = "uploads/" + user.getId() + "/" + S3_FILE_NAME;

        Category category = new Category();
        category.setCategoryId(CodeConstants.CATEGORY_NATURE);
        category.setName(CATEGORY_NAME);
        categoryRepository.save(category);

        when(s3Service.existsInS3(anyString())).thenReturn(true);
    }

    /** 投稿に必要な項目に、撮影場所の出どころの項目を足したリクエストを作る。null の項目は送らない。 */
    private Map<String, Object> createRequest(
            Integer locationSource, Integer locationConfidence, Boolean locationFromExif) {
        Map<String, Object> request = new HashMap<>();
        request.put("s3ObjectKey", s3ObjectKey);
        request.put("takenAt", "2025-11-11T14:30:00");
        request.put("latitude", 35.658581);
        request.put("longitude", 139.745433);
        request.put("categories", List.of(CATEGORY_NAME));
        request.put("locationSource", locationSource);
        request.put("locationConfidence", locationConfidence);
        request.put("locationFromExif", locationFromExif);
        request.values().removeIf(value -> value == null);
        return request;
    }

    private ResultActions postPhoto(Map<String, Object> request) throws Exception {
        return mockMvc.perform(post(ENDPOINT_PHOTOS)
                .with(csrf())
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(request)));
    }

    private Map<String, Object> findSavedRow() {
        photoRepository.flush();
        return jdbcTemplate.queryForMap(
                "SELECT location_source, location_confidence, location_from_exif FROM photos WHERE s3_object_key = ?",
                s3ObjectKey);
    }

    /** 400 になり、指定した項目のエラーが返り、写真が作られないことを確かめる。 */
    private void assertRejected(Map<String, Object> request, String field) throws Exception {
        long photosBefore = photoRepository.count();

        postPhoto(request)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR))
                .andExpect(jsonPath("$.errors[*].field", hasItem(field)));

        assertThat(photoRepository.count()).isEqualTo(photosBefore);
    }

    @ParameterizedTest(name = "source = {0}, confidence = {1}")
    @CsvSource({
            "1501, , true",
            "1502, 1801, false",
            "1502, 1802, false",
            "1502, 1803, false",
            "1503, , false"
    })
    @DisplayName("Spec#165 - 出どころと信頼度を保存し、GPS の写真だけ location_from_exif を true にする")
    void testCreatePhoto_WithLocationSource_Saved(
            Integer locationSource, Integer locationConfidence, boolean expectedFromExif) throws Exception {
        postPhoto(createRequest(locationSource, locationConfidence, null)).andExpect(status().isCreated());

        Map<String, Object> row = findSavedRow();
        assertThat(row.get("location_source")).isEqualTo(locationSource);
        assertThat(row.get("location_confidence")).isEqualTo(locationConfidence);
        assertThat(row.get("location_from_exif")).isEqualTo(expectedFromExif);
    }

    @ParameterizedTest(name = "locationFromExif = {0}")
    @CsvSource({"true, 1501, true", "false, 1503, false", ", 1503, false"})
    @DisplayName("Spec#165 - 出どころを送らない更新前の画面では、locationFromExif から出どころを決める")
    void testCreatePhoto_WithoutLocationSource_ResolvedFromExifFlag(
            Boolean locationFromExif, int expectedSource, boolean expectedFromExif) throws Exception {
        postPhoto(createRequest(null, null, locationFromExif)).andExpect(status().isCreated());

        Map<String, Object> row = findSavedRow();
        assertThat(row.get("location_source")).isEqualTo(expectedSource);
        assertThat(row.get("location_confidence")).isNull();
        assertThat(row.get("location_from_exif")).isEqualTo(expectedFromExif);
    }

    @Test
    @DisplayName("Spec#165 - 出どころと locationFromExif が食い違ったら、出どころに合わせる")
    void testCreatePhoto_ConflictingExifFlag_FollowsLocationSource() throws Exception {
        postPhoto(createRequest(1502, 1801, true)).andExpect(status().isCreated());

        Map<String, Object> row = findSavedRow();
        assertThat(row.get("location_source")).isEqualTo(1502);
        assertThat(row.get("location_from_exif")).isEqualTo(false);
    }

    @Test
    @DisplayName("Spec#165 - 知らない出どころ・信頼度のコードは 400 を返す")
    void testCreatePhoto_UnknownCodes_ReturnsBadRequest() throws Exception {
        assertRejected(createRequest(1504, null, null), "locationSource");
        assertRejected(createRequest(1502, 1804, null), "locationConfidence");
    }

    @Test
    @DisplayName("Spec#165 - 信頼度が照合の写真で抜けている・ほかの写真で送られたら 400 を返す")
    void testCreatePhoto_ConfidenceMismatch_ReturnsBadRequest() throws Exception {
        assertRejected(createRequest(1502, null, null), "locationConfidence");
        assertRejected(createRequest(1501, 1801, null), "locationConfidence");
        assertRejected(createRequest(null, 1801, true), "locationConfidence");
    }

    @Test
    @DisplayName("Spec#165 - 投稿と詳細の応答から、場所をどう決めたかは分からない")
    void testResponses_DoNotRevealLocationSource() throws Exception {
        String posted = postPhoto(createRequest(1502, 1801, null))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        int photoId = objectMapper.readTree(posted).at("/photo/photo_id").intValue();

        String detail = mockMvc.perform(get(ENDPOINT_PHOTOS + "/" + photoId)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasSuggestionDistanceLimit").value(true))
                .andReturn().getResponse().getContentAsString();

        assertThat(posted + detail)
                .doesNotContain("locationSource")
                .doesNotContain("locationConfidence")
                .doesNotContain("locationFromExif");
    }
}
