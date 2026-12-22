package com.photlas.backend.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.AuthExchangeService;
import com.photlas.backend.service.TokenCleanupService;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: 使い捨てコードを通行証に取り替える API のテスト。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class AuthExchangeControllerTest {

    /** RFC 7636 の Appendix B に載っている例の組み合わせ */
    private static final String VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    private static final String CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private AuthExchangeService authExchangeService;
    @Autowired
    private TokenCleanupService tokenCleanupService;
    @Autowired
    private EntityManager entityManager;
    @Autowired
    private JdbcTemplate jdbcTemplate;

    private User user;

    @BeforeEach
    void setUp() {
        User newUser = new User("exchange", "exchange@example.com", null, CodeConstants.ROLE_USER);
        newUser.setEmailVerified(true);
        user = userRepository.saveAndFlush(newUser);
    }

    @Test
    @DisplayName("Spec#163 - アプリは、コードを通行証と更新用トークンに1回だけ取り替えられる")
    void testExchange_App_WorksOnlyOnce() throws Exception {
        String code = authExchangeService.issueForLogin(user.getId(), CHALLENGE);

        exchange(code, VERIFIER, "APP").andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty())
                .andExpect(jsonPath("$.linkConfirmationRequired").value(false))
                .andExpect(jsonPath("$.linkConfirmationToken").doesNotExist());

        assertCodeRejected(exchange(code, VERIFIER, "APP"));
    }

    @Test
    @DisplayName("Spec#163 - clientType がなければ、更新用トークンは返さない")
    void testExchange_Web_ReturnsAccessTokenOnly() throws Exception {
        String code = authExchangeService.issueForLogin(user.getId(), CHALLENGE);

        exchange(code, VERIFIER, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").doesNotExist());
    }

    @Test
    @DisplayName("Spec#163 - code_verifier が違うと断り、本物のアプリはそのあとも取り替えられる")
    void testExchange_WrongVerifier_RejectedWithoutConsuming() throws Exception {
        String code = authExchangeService.issueForLogin(user.getId(), CHALLENGE);

        assertCodeRejected(exchange(code, "a".repeat(43), "APP"));

        exchange(code, VERIFIER, "APP").andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - 60秒を過ぎたコードと、知らないコードは断る")
    void testExchange_ExpiredOrUnknown_Rejected() throws Exception {
        String code = authExchangeService.issueForLogin(user.getId(), CHALLENGE);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT EXTRACT(EPOCH FROM expires_at - created_at) FROM auth_exchange_codes WHERE user_id = ?",
                Integer.class, user.getId())).isEqualTo(60);
        expireCodes();

        assertCodeRejected(exchange(code, VERIFIER, "APP"));
        assertCodeRejected(exchange("unknown", VERIFIER, "APP"));
    }

    @Test
    @DisplayName("Spec#163 - コードを出したあとに停止・退会した人は、ログインできない")
    void testExchange_SuspendedOrDeleted_Rejected() throws Exception {
        for (String clientType : new String[] {"APP", "WEB"}) {
            user.setRole(CodeConstants.ROLE_SUSPENDED);
            userRepository.saveAndFlush(user);
            exchange(authExchangeService.issueForLogin(user.getId(), CHALLENGE), VERIFIER, clientType)
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_SUSPENDED));

            user.setRole(CodeConstants.ROLE_USER);
            user.setDeletedAt(LocalDateTime.now());
            userRepository.saveAndFlush(user);
            assertCodeRejected(exchange(
                    authExchangeService.issueForLogin(user.getId(), CHALLENGE), VERIFIER, clientType));
            user.setDeletedAt(null);
        }
    }

    @Test
    @DisplayName("Spec#163 - 連携の確認が必要なときは、確認用トークンを返し、通行証は返さない")
    void testExchange_PendingLink_ReturnsConfirmationToken() throws Exception {
        String code = authExchangeService.issueForLink(
                new PendingOAuthLink(user.getId(), OAuthProvider.LINE, "line-user", user.getEmail()), CHALLENGE);

        exchange(code, VERIFIER, "APP").andExpect(status().isOk())
                .andExpect(jsonPath("$.linkConfirmationRequired").value(true))
                .andExpect(jsonPath("$.linkConfirmationToken").isNotEmpty())
                .andExpect(jsonPath("$.provider").value("LINE"))
                .andExpect(jsonPath("$.token").doesNotExist())
                .andExpect(jsonPath("$.refreshToken").doesNotExist());
    }

    @Test
    @DisplayName("Spec#163 - 連携の確認を待つ間に退会した人は、確認しても連携もログインもできない")
    void testExchange_PendingLinkOfDeletedUser_CannotLogIn() throws Exception {
        String code = authExchangeService.issueForLink(
                new PendingOAuthLink(user.getId(), OAuthProvider.LINE, "line-user", user.getEmail()), CHALLENGE);
        user.setDeletedAt(LocalDateTime.now());
        userRepository.saveAndFlush(user);

        String body = exchange(code, VERIFIER, "APP").andExpect(status().isOk())
                .andExpect(jsonPath("$.token").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        String linkToken = objectMapper.readTree(body).path("linkConfirmationToken").asText();

        mockMvc.perform(post("/api/v1/auth/oauth2/confirm-link").contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("token", linkToken, "clientType", "APP"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ACCOUNT_DELETED));
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM user_oauth_connections WHERE user_id = ?",
                Integer.class, user.getId())).isZero();
    }

    @Test
    @DisplayName("Spec#163 - コードや code_verifier がない・形が違う要求は400にする")
    void testExchange_InvalidInput_ReturnsBadRequest() throws Exception {
        exchange(null, VERIFIER, "APP").andExpect(status().isBadRequest());
        exchange("a".repeat(101), VERIFIER, "APP").andExpect(status().isBadRequest());
        for (String verifier : new String[] {null, "a".repeat(42), "a".repeat(129), "あ".repeat(43)}) {
            exchange("code", verifier, "APP").andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR));
        }
    }

    @Test
    @DisplayName("Spec#163 - 期限の過ぎたコードは定期処理で消え、期限内のコードは残る")
    void testCleanup_RemovesOnlyExpiredCodes() {
        authExchangeService.issueForLogin(user.getId(), CHALLENGE);
        expireCodes();
        authExchangeService.issueForLogin(user.getId(), CHALLENGE);

        tokenCleanupService.cleanupExpiredTokens();

        assertThat(countCodes()).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#163 - ユーザーを物理削除すると、使い捨てコードも消える")
    void testDeleteUser_RemovesCodes() {
        authExchangeService.issueForLogin(user.getId(), CHALLENGE);

        jdbcTemplate.update("DELETE FROM users WHERE id = ?", user.getId());

        assertThat(countCodes()).isZero();
    }

    private ResultActions exchange(String code, String codeVerifier, String clientType) throws Exception {
        Map<String, String> body = new HashMap<>();
        body.put("code", code);
        body.put("codeVerifier", codeVerifier);
        body.put("clientType", clientType);
        return mockMvc.perform(post("/api/v1/auth/exchange").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(body)));
    }

    private static void assertCodeRejected(ResultActions result) throws Exception {
        result.andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.EXCHANGE_CODE_INVALID));
    }

    private void expireCodes() {
        jdbcTemplate.update("UPDATE auth_exchange_codes SET expires_at = ? WHERE user_id = ?",
                LocalDateTime.now().minusSeconds(1), user.getId());
        // SQL で直接変えたので、読み込み済みの古い値を捨てる
        entityManager.clear();
    }

    private int countCodes() {
        return jdbcTemplate.queryForObject("SELECT COUNT(*) FROM auth_exchange_codes WHERE user_id = ?",
                Integer.class, user.getId());
    }
}
