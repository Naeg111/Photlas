package com.photlas.backend.filter;

import com.photlas.backend.config.RateLimitConfig;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.AppSessionService;
import com.photlas.backend.service.RefreshRateLimiter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: 取り直しのレート制限（端末ごとと IP ごと）のテスト。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class RefreshRateLimitTest {

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private RateLimitFilter rateLimitFilter;
    @Autowired
    private RefreshRateLimiter refreshRateLimiter;
    @Autowired
    private AppSessionService appSessionService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private RateLimitConfig rateLimitConfig;

    private int originalAuth;
    private int originalPerDevice;
    private int originalPerIp;

    /** 上限は static で全テストが共有するため、ここで変えて、終わったら元に戻す。 */
    @BeforeEach
    void setUp() {
        originalAuth = RateLimitConfig.getAuthRateLimit();
        originalPerDevice = RateLimitConfig.getRefreshPerDeviceRateLimit();
        originalPerIp = RateLimitConfig.getRefreshPerIpRateLimit();
        setLimits(1, 2, 5);
    }

    @AfterEach
    void tearDown() {
        setLimits(originalAuth, originalPerDevice, originalPerIp);
    }

    private void setLimits(int auth, int perDevice, int perIp) {
        rateLimitConfig.setAuthRateLimit(auth);
        rateLimitConfig.setRefreshPerDeviceRateLimit(perDevice);
        rateLimitConfig.setRefreshPerIpRateLimit(perIp);
        rateLimitFilter.clearCache();
        refreshRateLimiter.clearCache();
    }

    @Test
    @DisplayName("Spec#163 - 1つの端末が上限を超えても、同じ IP のほかの端末は取り直せる")
    void testRefresh_LimitedPerDevice() throws Exception {
        User user = userRepository.saveAndFlush(
                new User("limited", "limited@example.com", "hashed", CodeConstants.ROLE_USER));
        String phone = appSessionService.start(user).refreshToken();
        String tablet = appSessionService.start(user).refreshToken();

        // 取り替えから60秒以内なので、同じトークンで何度でも取り直せる
        refresh(phone).andExpect(status().isOk());
        refresh(phone).andExpect(status().isOk());
        refresh(phone).andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        refresh(tablet).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - でたらめなトークンの大量送信は、IP ごとの上限で止まる")
    void testRefresh_LimitedPerIp() throws Exception {
        for (int i = 0; i < 5; i++) {
            refresh("unknown-" + i).andExpect(status().isUnauthorized());
        }

        refresh("unknown-last").andExpect(status().isTooManyRequests());
    }

    private ResultActions refresh(String refreshToken) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON)
                .content("{\"refreshToken\":\"" + refreshToken + "\"}"));
    }
}
