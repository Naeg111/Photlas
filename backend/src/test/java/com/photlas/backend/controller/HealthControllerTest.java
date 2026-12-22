package com.photlas.backend.controller;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;
import com.photlas.backend.config.InternalApiKeyVerifier;
import com.photlas.backend.config.ApiAuthenticationEntryPoint;
import com.photlas.backend.config.SecurityConfig;
import com.photlas.backend.service.JwtService;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * HealthController のテストクラス
 * TDD Red-Green-Refactor サイクルでの開発
 *
 * Spec#1 要件:
 * - GET /api/v1/health エンドポイント
 * - 200 OK ステータス
 * - {"status":"UP"} レスポンス
 */
@WebMvcTest(HealthController.class)
@Import({SecurityConfig.class, InternalApiKeyVerifier.class, ApiAuthenticationEntryPoint.class})
class HealthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private JwtService jwtService;

    @Test
    void healthEndpoint_shouldReturn200OK() throws Exception {
        // Red: このテストは最初失敗する（HealthControllerが存在しないため）
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk());
    }

    @Test
    void healthEndpoint_shouldReturnCorrectContentType() throws Exception {
        // Red: JSONコンテンツタイプの確認
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/json"));
    }

    @Test
    void healthEndpoint_shouldReturnStatusUp() throws Exception {
        // Red: 正確なレスポンス内容の確認
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/json"))
                .andExpect(jsonPath("$.status").value("UP"));
    }
}
