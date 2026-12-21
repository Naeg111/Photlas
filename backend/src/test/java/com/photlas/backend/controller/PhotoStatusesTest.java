package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.support.PhotoPostTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.util.stream.Collectors;
import java.util.stream.LongStream;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - 審査の状態をまとめて返す API（GET /api/v1/photos/statuses）のテスト */
@Transactional
class PhotoStatusesTest extends PhotoPostTestBase {

    private static final String ENDPOINT = "/api/v1/photos/statuses";

    private User user;
    private Spot spot;

    @BeforeEach
    void setUp() {
        user = createUser("statuses", CodeConstants.ROLE_USER);
        spot = createSpot(user);
    }

    private ResultActions getStatuses(String ids) throws Exception {
        return mockMvc.perform(get(ENDPOINT).param("ids", ids).header("Authorization", bearer(user)));
    }

    @Test
    @DisplayName("Spec#162 - 自分の写真の状態を返す。削除済みも返し、ほかの人の写真とない写真は含めない")
    void testGetStatuses_ReturnsOwnPhotosOnly() throws Exception {
        Photo pending = savePhoto(user, spot, newKey(user), CodeConstants.MODERATION_STATUS_PENDING_REVIEW);
        Photo removed = savePhoto(user, spot, newKey(user), CodeConstants.MODERATION_STATUS_REMOVED);
        User other = createUser("statusother", CodeConstants.ROLE_USER);
        Photo others = savePhoto(other, spot, newKey(other), CodeConstants.MODERATION_STATUS_PUBLISHED);

        getStatuses(pending.getPhotoId() + "," + removed.getPhotoId() + "," + others.getPhotoId() + ",999999999")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[*].photoId", containsInAnyOrder(
                        pending.getPhotoId().intValue(), removed.getPhotoId().intValue())))
                .andExpect(jsonPath("$[*].moderationStatus", containsInAnyOrder(
                        CodeConstants.MODERATION_STATUS_PENDING_REVIEW, CodeConstants.MODERATION_STATUS_REMOVED)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", ",", "1,,2", "1,abc", "1.5"})
    @DisplayName("Spec#162 - ids が空・数字でない値を含むときは 400")
    void testGetStatuses_InvalidIds_ReturnsBadRequest(String ids) throws Exception {
        getStatuses(ids).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Spec#162 - ids がないときは 400")
    void testGetStatuses_MissingIds_ReturnsBadRequest() throws Exception {
        mockMvc.perform(get(ENDPOINT).header("Authorization", bearer(user))).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Spec#162 - ids は20個まで。21個は 400")
    void testGetStatuses_TooManyIds_ReturnsBadRequest() throws Exception {
        String twentyIds = LongStream.rangeClosed(1, 20).mapToObj(Long::toString).collect(Collectors.joining(","));

        getStatuses(twentyIds).andExpect(status().isOk());
        getStatuses(twentyIds + ",21").andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Spec#162 - 未ログインは 401（写真閲覧のログイン不要の設定に入らない）")
    void testGetStatuses_Unauthenticated_ReturnsUnauthorized() throws Exception {
        mockMvc.perform(get(ENDPOINT).param("ids", "1")).andExpect(status().isUnauthorized());
    }
}
