package com.photlas.backend.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.filter.ForwardedHeaderFilter;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#182: 本番・ステージングと同じ設定（{@code server.forward-headers-strategy=framework}）で、
 * 細工した {@code X-Forwarded-Prefix} が応答に影響しないことを確かめる。
 */
@SpringBootTest(properties = "server.forward-headers-strategy=framework")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class ForwardedHeaderConfigTest {

    private static final String CACHEABLE_API = "/api/v1/categories";

    @Autowired private MockMvc mockMvc;
    @Autowired private List<FilterRegistrationBean<ForwardedHeaderFilter>> forwardedHeaderFilters;

    @ParameterizedTest
    @ValueSource(strings = {"/forged", "https://evil.example", "/%zz"})
    @DisplayName("Spec#182 - X-Forwarded-Prefix を付けても、ためてよい API の応答が変わらない")
    void forgedPrefixDoesNotChangeCacheableResponse(String prefix) throws Exception {
        mockMvc.perform(get(CACHEABLE_API).header("X-Forwarded-Prefix", prefix))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "public, max-age=300"));
    }

    @Test
    @DisplayName("Spec#182 - X-Forwarded-Proto は、これまでどおり読む（HTTPS のときだけ付くヘッダーが付く）")
    void stillRecognizesHttpsBehindLoadBalancer() throws Exception {
        mockMvc.perform(get(CACHEABLE_API).header("X-Forwarded-Proto", "https"))
                .andExpect(status().isOk())
                .andExpect(header().exists("Strict-Transport-Security"));
    }

    @Test
    @DisplayName("Spec#182 - Spring Boot の標準のフィルターと、二重に登録されない")
    void registersOnlyOneForwardedHeaderFilter() {
        assertThat(forwardedHeaderFilters).hasSize(1);
    }
}
