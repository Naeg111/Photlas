package com.photlas.backend.controller;

import com.photlas.backend.dto.PhotoAnalyzeResponse;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.service.DailyQuotaService;
import com.photlas.backend.service.DailyQuotaType;
import com.photlas.backend.service.PhotoAnalyzeService;
import com.photlas.backend.support.PhotoPostTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#162 - AI 解析の24時間の上限と、停止中の確認のテスト */
@Transactional
class PhotoAnalyzeQuotaTest extends PhotoPostTestBase {

    private static final int LIMIT = 150;

    @Autowired
    private DailyQuotaService dailyQuotaService;

    @MockBean
    private PhotoAnalyzeService photoAnalyzeService;

    private User user;

    @BeforeEach
    void setUp() throws Exception {
        user = createUser("analyzequota", CodeConstants.ROLE_USER);
        when(photoAnalyzeService.analyze(any(byte[].class), any(), any())).thenReturn(PhotoAnalyzeResponse.empty());
    }

    private ResultActions analyze(byte[] content) throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "a.jpg", MediaType.IMAGE_JPEG_VALUE, content);
        return mockMvc.perform(multipart("/api/v1/photos/analyze").file(file)
                .header("Authorization", bearer(user)));
    }

    private ResultActions analyze() throws Exception {
        return analyze("image".getBytes());
    }

    private void use(int times) {
        for (int i = 0; i < times; i++) {
            dailyQuotaService.tryConsume(DailyQuotaType.ANALYZE, user.getId(), LIMIT);
        }
    }

    private int used() {
        return dailyQuotaService.getUsage(DailyQuotaType.ANALYZE, user.getId()).used();
    }

    @Test
    @DisplayName("Spec#162 - 解析は150回目まで通り、151回目は 429（ANALYZE_QUOTA_EXCEEDED）")
    void testAnalyze_RefusesAfterLimit() throws Exception {
        use(LIMIT - 1);

        analyze().andExpect(status().isOk());
        analyze().andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value(ErrorCodes.ANALYZE_QUOTA_EXCEEDED));
        assertThat(used()).isEqualTo(LIMIT);
    }

    @Test
    @DisplayName("Spec#162 - 解析の上限に達しても、写真の閲覧などほかの API は使える")
    void testAnalyzeLimit_DoesNotAffectOtherApis() throws Exception {
        use(LIMIT);

        mockMvc.perform(get("/api/v1/photos/999999999").header("Authorization", bearer(user)))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("Spec#162 - 空のファイルで断った呼び出しは回数に数えない")
    void testAnalyze_EmptyFile_IsNotCounted() throws Exception {
        analyze(new byte[0]).andExpect(status().isBadRequest());

        assertThat(used()).isZero();
    }

    @Test
    @DisplayName("Spec#162 - 上限の確認を通ったあとに失敗した解析も数える")
    void testAnalyze_FailureAfterCheck_IsCounted() throws Exception {
        when(photoAnalyzeService.analyze(any(byte[].class), any(), any()))
                .thenThrow(new IllegalArgumentException("画像が読めない"));

        analyze().andExpect(status().isBadRequest());

        assertThat(used()).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#162 - 停止中は解析しない（403）。回数にも数えない")
    void testAnalyze_Suspended_ReturnsForbidden() throws Exception {
        suspendUntil(user, LocalDateTime.now().plusDays(1));

        analyze().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_SUSPENDED));

        assertThat(used()).isZero();
        verify(photoAnalyzeService, never()).analyze(any(byte[].class), any(), any());
    }
}
