package com.photlas.backend.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.entity.Category;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.repository.CategoryRepository;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.SpotRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.service.S3Service;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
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

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#161: 投稿 API の撮影日時（takenAt）と UTC オフセットのテスト
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
public class PhotoControllerTakenAtTest {

    private static final String ENDPOINT_PHOTOS = "/api/v1/photos";
    private static final String TEST_EMAIL = "taken-at@example.com";
    private static final String CATEGORY_NAME = "自然風景";
    private static final String S3_FILE_NAME = "00000000-0000-0000-0000-000000000161.jpg";
    private static final String VALID_TAKEN_AT = "2025-11-11T14:30:00";
    private static final DateTimeFormatter TAKEN_AT_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss");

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
    private SpotRepository spotRepository;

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
        user.setUsername("takenatuser");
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

    /** 投稿に必要な項目だけを入れたリクエストを作る。 */
    private Map<String, Object> createRequest(String takenAt) {
        Map<String, Object> request = new HashMap<>();
        request.put("s3ObjectKey", s3ObjectKey);
        request.put("takenAt", takenAt);
        request.put("latitude", 35.658581);
        request.put("longitude", 139.745433);
        request.put("categories", List.of(CATEGORY_NAME));
        return request;
    }

    private Map<String, Object> createRequestWithOffset(Object offsetMinutes, Object offsetSource) {
        Map<String, Object> request = createRequest(VALID_TAKEN_AT);
        if (offsetMinutes != null) {
            request.put("takenAtOffsetMinutes", offsetMinutes);
        }
        if (offsetSource != null) {
            request.put("takenAtOffsetSource", offsetSource);
        }
        return request;
    }

    private ResultActions postPhoto(Map<String, Object> request) throws Exception {
        return mockMvc.perform(post(ENDPOINT_PHOTOS)
                .with(csrf())
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(request)));
    }

    /** 400 になり、指定した項目のエラーが返り、写真もスポットも作られないことを確かめる。 */
    private void assertRejected(Map<String, Object> request, String field) throws Exception {
        long spotsBefore = spotRepository.count();
        long photosBefore = photoRepository.count();

        postPhoto(request)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR))
                .andExpect(jsonPath("$.errors[*].field", hasItem(field)));

        assertThat(spotRepository.count()).isEqualTo(spotsBefore);
        assertThat(photoRepository.count()).isEqualTo(photosBefore);
    }

    private Map<String, Object> findSavedRow() {
        photoRepository.flush();
        return jdbcTemplate.queryForMap(
                "SELECT shot_at, shot_at_offset_minutes, shot_at_offset_source FROM photos WHERE s3_object_key = ?",
                s3ObjectKey);
    }

    private static String utcNowPlus(long days, long minutes) {
        return LocalDateTime.now(ZoneOffset.UTC).plusDays(days).plusMinutes(minutes).format(TAKEN_AT_FORMAT);
    }

    // ---------- 撮影日時の形式 ----------

    @ParameterizedTest(name = "takenAt = \"{0}\"")
    @ValueSource(strings = {
            "not-a-date",
            "2025:11:11 14:30:00",
            "2025-11-11",
            "2025-11-11T14:30",
            "2025-02-30T10:00:00",
            "2025-11-11T25:00:00",
            "NaN-NaN-NaNTNaN:NaN:NaN"
    })
    @DisplayName("Spec#161 - 撮影日時の形式がおかしい投稿は、500 ではなく 400 を返し、スポットも作らない")
    void testCreatePhoto_MalformedTakenAt_ReturnsBadRequest(String takenAt) throws Exception {
        assertRejected(createRequest(takenAt), "takenAt");
    }

    @ParameterizedTest(name = "takenAt = \"{0}\"")
    @ValueSource(strings = {
            "2025-11-11T14:30:00Z",
            "2025-11-11T14:30:00+09:00",
            "2025-11-11T14:30:00.123"
    })
    @DisplayName("Spec#161 - 末尾に Z・+09:00・小数の秒が付いた撮影日時は 400 を返す")
    void testCreatePhoto_TakenAtWithSuffix_ReturnsBadRequest(String takenAt) throws Exception {
        assertRejected(createRequest(takenAt), "takenAt");
    }

    // ---------- 撮影日時の範囲 ----------

    @Test
    @DisplayName("Spec#161 - 1990年より前の撮影日時は 400 を返す")
    void testCreatePhoto_TakenAtBefore1990_ReturnsBadRequest() throws Exception {
        assertRejected(createRequest("1989-12-31T23:59:59"), "takenAt");
    }

    @Test
    @DisplayName("Spec#161 - 今の UTC + 2日より後の撮影日時は 400 を返す")
    void testCreatePhoto_TakenAtTooFarInFuture_ReturnsBadRequest() throws Exception {
        assertRejected(createRequest(utcNowPlus(2, 5)), "takenAt");
    }

    @Test
    @DisplayName("Spec#161 - 1990年1月1日 0:00 ちょうどの撮影日時は投稿できる")
    void testCreatePhoto_TakenAtAtLowerBound_ReturnsCreated() throws Exception {
        postPhoto(createRequest("1990-01-01T00:00:00")).andExpect(status().isCreated());
    }

    @Test
    @DisplayName("Spec#161 - 今の UTC + 2日以内の撮影日時は投稿できる（UTC より進んだ地域で撮った写真のため）")
    void testCreatePhoto_TakenAtWithinTwoDays_ReturnsCreated() throws Exception {
        postPhoto(createRequest(utcNowPlus(2, -5))).andExpect(status().isCreated());
    }

    // ---------- UTC オフセット ----------

    @ParameterizedTest(name = "offset = {0}, source = {1}")
    @CsvSource({"540, 1601", "-300, 1601", "345, 1601", "840, 1602", "-720, 1602", "0, 1601"})
    @DisplayName("Spec#161 - オフセットと出どころを送ると、撮影日時を変えずに写真に保存する")
    void testCreatePhoto_WithOffset_SavesOffset(int offsetMinutes, int offsetSource) throws Exception {
        postPhoto(createRequestWithOffset(offsetMinutes, offsetSource)).andExpect(status().isCreated());

        Map<String, Object> row = findSavedRow();
        assertThat(row.get("shot_at").toString()).startsWith("2025-11-11 14:30:00");
        assertThat(row.get("shot_at_offset_minutes")).isEqualTo(offsetMinutes);
        assertThat(row.get("shot_at_offset_source")).isEqualTo(offsetSource);
    }

    @Test
    @DisplayName("Spec#161 - オフセットなしでも投稿でき、オフセットと出どころは NULL になる")
    void testCreatePhoto_WithoutOffset_SavesNull() throws Exception {
        postPhoto(createRequest(VALID_TAKEN_AT)).andExpect(status().isCreated());

        Map<String, Object> row = findSavedRow();
        assertThat(row.get("shot_at_offset_minutes")).isNull();
        assertThat(row.get("shot_at_offset_source")).isNull();
    }

    @Test
    @DisplayName("Spec#161 - オフセットだけを送ると 400 を返す")
    void testCreatePhoto_OffsetWithoutSource_ReturnsBadRequest() throws Exception {
        assertRejected(createRequestWithOffset(540, null), "takenAtOffsetSource");
    }

    @Test
    @DisplayName("Spec#161 - 出どころだけを送ると 400 を返す")
    void testCreatePhoto_SourceWithoutOffset_ReturnsBadRequest() throws Exception {
        assertRejected(createRequestWithOffset(null, 1601), "takenAtOffsetMinutes");
    }

    @ParameterizedTest(name = "offset = {0}")
    @ValueSource(ints = {-735, 855, 550, 1})
    @DisplayName("Spec#161 - オフセットが範囲外、または15分の倍数でないと 400 を返す")
    void testCreatePhoto_InvalidOffset_ReturnsBadRequest(int offsetMinutes) throws Exception {
        assertRejected(createRequestWithOffset(offsetMinutes, 1601), "takenAtOffsetMinutes");
    }

    @ParameterizedTest(name = "source = {0}")
    @ValueSource(ints = {1600, 1603, 0})
    @DisplayName("Spec#161 - 知らない出どころのコードは 400 を返す")
    void testCreatePhoto_UnknownOffsetSource_ReturnsBadRequest(int offsetSource) throws Exception {
        assertRejected(createRequestWithOffset(540, offsetSource), "takenAtOffsetSource");
    }

    @Test
    @DisplayName("Spec#161 - 投稿の応答にオフセットを含めない")
    void testCreatePhoto_ResponseDoesNotContainOffset() throws Exception {
        String body = postPhoto(createRequestWithOffset(540, 1601))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        assertThat(body).doesNotContainIgnoringCase("offset");
    }
}
