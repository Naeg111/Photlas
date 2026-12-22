package com.photlas.backend.controller;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: アプリの最低バージョンの API のテスト。値は application-test.properties で決めている。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AppVersionControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    @DisplayName("Spec#163 - ログインなしで、設定した最低バージョンを返す")
    void testGetVersionRequirements_ReturnsConfiguredValues() throws Exception {
        mockMvc.perform(get("/api/v1/app/version-requirements"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.iosMinVersion").value("1.2.0"))
                .andExpect(jsonPath("$.androidMinVersion").value("1.3.0"));
    }
}
