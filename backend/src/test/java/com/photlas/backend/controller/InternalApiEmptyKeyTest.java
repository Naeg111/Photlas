package com.photlas.backend.controller;

import com.photlas.backend.service.S3Service;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#162 - 内部用の API の鍵を設定し忘れて空になっているときのテスト。
 * 本番の設定は {@code ${MODERATION_API_KEY:}} のため、環境変数がないと鍵が空になる。
 */
@SpringBootTest(properties = "moderation.api-key=")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class InternalApiEmptyKeyTest {

    @MockitoBean
    private S3Service s3Service;
    @Autowired
    private MockMvc mockMvc;

    private static List<MockHttpServletRequestBuilder> internalCalls() {
        return List.of(
                post("/api/v1/internal/moderation/callback").contentType(MediaType.APPLICATION_JSON).content("{}"),
                post("/api/v1/internal/photos/lqip").contentType(MediaType.APPLICATION_JSON).content("{}"),
                get("/api/v1/internal/moderation/stale-check"));
    }

    @Test
    @DisplayName("Spec#162 - 鍵の設定が空のときは、空の鍵を付けた呼び出しも 401 で断る")
    void testInternalApi_EmptyKeyConfigured_RejectsEmptyKey() throws Exception {
        for (MockHttpServletRequestBuilder call : internalCalls()) {
            mockMvc.perform(call.header("X-API-Key", "")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    @DisplayName("Spec#162 - 鍵の設定が空のときは、テスト用の既定の鍵も認めない")
    void testInternalApi_EmptyKeyConfigured_RejectsDefaultKey() throws Exception {
        for (MockHttpServletRequestBuilder call : internalCalls()) {
            mockMvc.perform(call.header("X-API-Key", "test-moderation-api-key")).andExpect(status().isUnauthorized());
        }
    }
}
