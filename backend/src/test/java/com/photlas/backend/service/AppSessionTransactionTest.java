package com.photlas.backend.service;

import com.photlas.backend.dto.AppSessionTokens;
import com.photlas.backend.dto.ClientType;
import com.photlas.backend.dto.ExchangeCodeRequest;
import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.InvalidExchangeCodeException;
import com.photlas.backend.exception.InvalidRefreshTokenException;
import com.photlas.backend.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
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
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#163: 保存・取り消し・同時実行のテスト。
 * 本物のコミットとロックで確かめるため、テスト全体をトランザクションで包まない。
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AppSessionTransactionTest {

    private static final String PROVIDER_USER_ID = "app-session-google-sub";
    /** RFC 7636 の Appendix B に載っている例の組み合わせ */
    private static final String CODE_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    private static final String CODE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private AppSessionService appSessionService;
    @Autowired
    private AuthExchangeService authExchangeService;
    @Autowired
    private OAuthLinkConfirmationService oauthLinkConfirmationService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private TransactionTemplate transactionTemplate;

    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private User user;

    @BeforeEach
    void setUp() {
        User newUser = new User("apptx", "app-tx@example.com", "hashed", CodeConstants.ROLE_USER);
        newUser.setEmailVerified(true);
        user = userRepository.saveAndFlush(newUser);
    }

    @AfterEach
    void tearDown() {
        executor.shutdownNow();
        jdbcTemplate.update("DELETE FROM users WHERE id = ?", user.getId());
    }

    @Test
    @DisplayName("Spec#163 - 使い回しを見つけたときの無効化は、401 を返しても取り消されない")
    void testReuseDetected_RevocationIsCommitted() {
        AppSessionTokens first = appSessionService.start(user);
        AppSessionTokens second = appSessionService.refresh(first.refreshToken());
        jdbcTemplate.update("UPDATE refresh_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NOT NULL",
                LocalDateTime.now().minusSeconds(61), user.getId());

        assertThatThrownBy(() -> appSessionService.refresh(first.refreshToken()))
                .isInstanceOf(InvalidRefreshTokenException.class);

        assertThat(countTokens("revoked_at IS NULL")).isZero();
        assertThatThrownBy(() -> appSessionService.refresh(second.refreshToken()))
                .isInstanceOf(InvalidRefreshTokenException.class);
    }

    @Test
    @DisplayName("Spec#163 - 同じトークンで同時に取り直しても、新しいトークンは1つだけになる")
    void testConcurrentRefresh_IssuesSingleToken() throws Exception {
        String refreshToken = appSessionService.start(user).refreshToken();
        CountDownLatch ready = new CountDownLatch(1);

        Future<AppSessionTokens> one = executor.submit(() -> refreshAfter(ready, refreshToken));
        Future<AppSessionTokens> other = executor.submit(() -> refreshAfter(ready, refreshToken));
        ready.countDown();

        assertThat(one.get(10, TimeUnit.SECONDS).refreshToken())
                .isEqualTo(other.get(10, TimeUnit.SECONDS).refreshToken());
        assertThat(countTokens("TRUE")).isEqualTo(2);
    }

    @Test
    @DisplayName("Spec#163 - 全端末の無効化と同時に取り直しても、新しいトークンは残らない")
    void testRefreshDuringRevokeAll_LeavesNoLiveToken() {
        String refreshToken = appSessionService.start(user).refreshToken();

        Future<AppSessionTokens> refresh = transactionTemplate.execute(status -> {
            appSessionService.revokeAll(user.getId());
            Future<AppSessionTokens> started = executor.submit(() -> appSessionService.refresh(refreshToken));
            assertStillWaiting(started);
            return started;
        });

        assertThatThrownBy(() -> refresh.get(10, TimeUnit.SECONDS))
                .isInstanceOf(ExecutionException.class)
                .hasCauseInstanceOf(InvalidRefreshTokenException.class);
        assertThat(countTokens("revoked_at IS NULL")).isZero();
    }

    @Test
    @DisplayName("Spec#163 - アプリから連携を確認すると、更新用トークンも返す")
    void testConfirmLink_App_ReturnsRefreshToken() throws Exception {
        confirmLinkFromApp(issueLinkToken())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(user.getEmail()))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty());
    }

    @Test
    @DisplayName("Spec#163 - 管理者のアプリからの連携の確認は断り、連携も保存しない")
    void testConfirmLink_AdminFromApp_LeavesNothing() throws Exception {
        jdbcTemplate.update("UPDATE users SET role = ? WHERE id = ?", CodeConstants.ROLE_ADMIN, user.getId());

        confirmLinkFromApp(issueLinkToken())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ADMIN_APP_LOGIN_NOT_ALLOWED));

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_oauth_connections WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();
    }

    @Test
    @DisplayName("Spec#163 - 使い捨てコードを同時に2回送っても、ログインできるのは1回だけ")
    void testConcurrentExchange_SucceedsOnlyOnce() throws Exception {
        String code = authExchangeService.issueForLogin(user.getId(), CODE_CHALLENGE);
        CountDownLatch ready = new CountDownLatch(1);

        Future<Boolean> one = executor.submit(() -> exchangeAfter(ready, code));
        Future<Boolean> other = executor.submit(() -> exchangeAfter(ready, code));
        ready.countDown();

        assertThat(List.of(one.get(10, TimeUnit.SECONDS), other.get(10, TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(true, false);
        assertThat(countTokens("TRUE")).isEqualTo(1);
    }

    private boolean exchangeAfter(CountDownLatch ready, String code) throws InterruptedException {
        ready.await(10, TimeUnit.SECONDS);
        try {
            authExchangeService.exchange(new ExchangeCodeRequest(code, CODE_VERIFIER, ClientType.APP));
            return true;
        } catch (InvalidExchangeCodeException e) {
            return false;
        }
    }

    private String issueLinkToken() {
        return oauthLinkConfirmationService.issue(new PendingOAuthLink(
                user.getId(), OAuthProvider.GOOGLE, PROVIDER_USER_ID, user.getEmail()));
    }

    private ResultActions confirmLinkFromApp(String linkToken) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/oauth2/confirm-link").contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"" + linkToken + "\",\"clientType\":\"APP\"}"));
    }

    private AppSessionTokens refreshAfter(CountDownLatch ready, String refreshToken) throws InterruptedException {
        ready.await(10, TimeUnit.SECONDS);
        return appSessionService.refresh(refreshToken);
    }

    /** 相手がロックを待ち始めるだけの時間、まだ終わっていないことを確かめる。 */
    private static void assertStillWaiting(Future<?> future) {
        try {
            Thread.sleep(500);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        assertThat(future.isDone()).isFalse();
    }

    private int countTokens(String condition) {
        return jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = ? AND " + condition,
                Integer.class, user.getId());
    }
}
