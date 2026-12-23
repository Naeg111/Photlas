package com.photlas.backend.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.dto.SetInitialPasswordRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.EmailChangeToken;
import com.photlas.backend.entity.PasswordResetToken;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.filter.RateLimitFilter;
import com.photlas.backend.repository.EmailChangeTokenRepository;
import com.photlas.backend.repository.PasswordResetTokenRepository;
import com.photlas.backend.repository.PasswordSetupCodeRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.AccountService;
import com.photlas.backend.service.EmailService;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.service.PasswordService;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Date;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: アプリのログイン・取り直し・ログアウトの API と、通行証が無効なときの 401 のテスト。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class AppSessionControllerTest {

    private static final String AUTH = "/api/v1/auth";
    private static final String EMAIL = "app-login@example.com";
    private static final String PASSWORD = "Password123";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private PasswordResetTokenRepository passwordResetTokenRepository;
    @Autowired
    private PasswordSetupCodeRepository passwordSetupCodeRepository;
    @Autowired
    private EmailChangeTokenRepository emailChangeTokenRepository;
    @Autowired
    private PasswordService passwordService;
    @Autowired
    private AccountService accountService;
    @Autowired
    private JwtService jwtService;
    @Autowired
    private RateLimitFilter rateLimitFilter;
    @MockitoBean
    private EmailService emailService;
    @Value("${jwt.secret}")
    private String jwtSecret;

    private User user;

    @BeforeEach
    void setUp() {
        rateLimitFilter.clearCache();
        user = new User("applogin", EMAIL, passwordEncoder.encode(PASSWORD), CodeConstants.ROLE_USER);
        user.setEmailVerified(true);
        user = userRepository.saveAndFlush(user);
    }

    @Test
    @DisplayName("Spec#163 - clientType が APP のときだけ、1時間の通行証と更新用トークンを返す")
    void testLogin_App_ReturnsRefreshToken() throws Exception {
        JsonNode app = body(login("APP").andExpect(status().isOk()));
        JsonNode web = body(login(null).andExpect(status().isOk()));

        assertThat(app.path("refreshToken").asText()).isNotBlank();
        assertThat(lifetimeMillis(app)).isEqualTo(3_600_000L);
        assertThat(web.has("refreshToken")).isFalse();
        assertThat(lifetimeMillis(web)).isEqualTo(86_400_000L);
    }

    @Test
    @DisplayName("Spec#163 - 管理者はアプリでログインできず、退会済みのアカウントも戻らない")
    void testLogin_AdminFromApp_RejectedWithoutRecovery() throws Exception {
        user.setRole(CodeConstants.ROLE_ADMIN);
        user.setDeletedAt(LocalDateTime.now());
        userRepository.saveAndFlush(user);

        login("APP").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ADMIN_APP_LOGIN_NOT_ALLOWED));

        assertThat(userRepository.findById(user.getId()).orElseThrow().getDeletedAt()).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - パスワードが違う管理者には、管理者だと分かるエラーを返さない")
    void testLogin_AdminWithWrongPassword_ReturnsInvalidCredentials() throws Exception {
        user.setRole(CodeConstants.ROLE_ADMIN);
        userRepository.saveAndFlush(user);

        postJson("/login", Map.of("email", EMAIL, "password", "Wrong12345", "clientType", "APP"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(ErrorCodes.INVALID_CREDENTIALS));
    }

    @Test
    @DisplayName("Spec#163 - ログインなしで取り直しとログアウトができ、ログアウト後は取り直せない")
    void testRefreshAndLogout_WithoutAccessToken() throws Exception {
        String first = refreshTokenOf(login("APP"));
        String second = refreshTokenOf(refresh(first).andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty()));

        postJson("/logout", Map.of("refreshToken", second)).andExpect(status().isNoContent());

        assertRefreshRejected(second);
    }

    @Test
    @DisplayName("Spec#163 - 更新用トークンがない・長すぎる要求は400にする")
    void testRefresh_InvalidInput_ReturnsBadRequest() throws Exception {
        postJson("/refresh", Map.of()).andExpect(status().isBadRequest());
        refresh("a".repeat(101)).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Spec#163 - パスワードの変更・再設定で、すべての端末が無効になる")
    void testPasswordChange_RevokesAllDevices() throws Exception {
        String beforeUpdate = refreshTokenOf(login("APP"));
        passwordService.updatePassword(EMAIL, PASSWORD, "NewPassword1");
        assertRefreshRejected(beforeUpdate);

        String beforeReset = refreshTokenOf(postJson("/login",
                Map.of("email", EMAIL, "password", "NewPassword1", "clientType", "APP")));
        passwordResetTokenRepository.save(new PasswordResetToken(user.getId(), "reset-token", inOneHour()));
        passwordService.resetPassword("reset-token", "NewPassword2");
        assertRefreshRejected(beforeReset);
    }

    @Test
    @DisplayName("Spec#163 - 初回パスワードの設定で、すべての端末が無効になる")
    void testInitialPassword_RevokesAllDevices() throws Exception {
        String refreshToken = refreshTokenOf(login("APP"));
        user.setPasswordHash(null);
        userRepository.saveAndFlush(user);

        passwordSetupCodeRepository.replace(
                user.getId(), passwordEncoder.encode("123456"), LocalDateTime.now().plusMinutes(10));
        passwordService.setInitialPassword(EMAIL, new SetInitialPasswordRequest("NewPassword1", "123456"));

        assertRefreshRejected(refreshToken);
    }

    @Test
    @DisplayName("Spec#163 - 退会で、すべての端末が無効になる")
    void testDeleteAccount_RevokesAllDevices() throws Exception {
        String refreshToken = refreshTokenOf(login("APP"));

        accountService.deleteAccount(EMAIL, PASSWORD, false);
        assertRefreshRejected(refreshToken);

        // 復旧しても、退会の前のログインは戻らない
        login("APP").andExpect(status().isOk());
        assertRefreshRejected(refreshToken);
    }

    @Test
    @DisplayName("Spec#163 - メールアドレスの変更で全端末が無効になり、通行証は返さない")
    void testConfirmEmailChange_RevokesAllDevicesAndReturnsNoToken() throws Exception {
        String refreshToken = refreshTokenOf(login("APP"));
        emailChangeTokenRepository.save(
                new EmailChangeToken(user.getId(), "changed@example.com", "change-token", inOneHour()));

        mockMvc.perform(get(AUTH + "/confirm-email-change").param("token", "change-token"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("changed@example.com"))
                .andExpect(jsonPath("$.token").doesNotExist());

        assertRefreshRejected(refreshToken);
    }

    @Test
    @DisplayName("Spec#163 - 期限切れ・壊れた通行証の 401 には ACCESS_TOKEN_INVALID が付く")
    void testProtectedApi_InvalidAccessToken_ReturnsDedicatedCode() throws Exception {
        String expired = Jwts.builder().subject(EMAIL)
                .expiration(new Date(System.currentTimeMillis() - 1000))
                .signWith(Keys.hmacShaKeyFor(jwtSecret.getBytes()), Jwts.SIG.HS256).compact();

        for (String token : new String[] {expired, "broken-token"}) {
            mockMvc.perform(get("/api/v1/users/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value(ErrorCodes.ACCESS_TOKEN_INVALID));
        }
    }

    @Test
    @DisplayName("Spec#163 - 通行証がない 401 には ACCESS_TOKEN_INVALID を付けない")
    void testProtectedApi_NoAccessToken_KeepsPlain401() throws Exception {
        String content = mockMvc.perform(get("/api/v1/users/me"))
                .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();

        assertThat(content).doesNotContain(ErrorCodes.ACCESS_TOKEN_INVALID);
    }

    @Test
    @DisplayName("Spec#163 - アプリの画面から通信でき、Retry-After を読める")
    void testCors_AppOrigins_ExposeRetryAfter() throws Exception {
        for (String origin : new String[] {"capacitor://localhost", "https://localhost"}) {
            mockMvc.perform(get("/api/v1/health").header(HttpHeaders.ORIGIN, origin))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, origin))
                    .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, HttpHeaders.RETRY_AFTER));
        }
    }

    private ResultActions login(String clientType) throws Exception {
        return postJson("/login", clientType == null
                ? Map.of("email", EMAIL, "password", PASSWORD)
                : Map.of("email", EMAIL, "password", PASSWORD, "clientType", clientType));
    }

    private ResultActions refresh(String refreshToken) throws Exception {
        return postJson("/refresh", Map.of("refreshToken", refreshToken));
    }

    private void assertRefreshRejected(String refreshToken) throws Exception {
        refresh(refreshToken).andExpect(status().isUnauthorized())
                // 公開したアプリがこの文字で見分けていて、あとから変えられないので、定数ではなく文字で確かめる
                .andExpect(jsonPath("$.code").value("REFRESH_TOKEN_INVALID"));
    }

    private ResultActions postJson(String path, Map<String, String> content) throws Exception {
        return mockMvc.perform(post(AUTH + path).contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(content)));
    }

    private JsonNode body(ResultActions result) throws Exception {
        return objectMapper.readTree(result.andReturn().getResponse().getContentAsString());
    }

    private String refreshTokenOf(ResultActions result) throws Exception {
        return body(result).path("refreshToken").asText();
    }

    private long lifetimeMillis(JsonNode response) {
        return jwtService.extractClaim(response.path("token").asText(),
                claims -> claims.getExpiration().getTime() - claims.getIssuedAt().getTime());
    }

    private static Date inOneHour() {
        return new Date(System.currentTimeMillis() + 3_600_000L);
    }
}
