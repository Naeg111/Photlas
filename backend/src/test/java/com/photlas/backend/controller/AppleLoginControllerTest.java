package com.photlas.backend.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.AccountService;
import com.photlas.backend.support.FakeProviderServer;
import com.photlas.backend.support.SocialLoginTestBase;
import com.photlas.backend.util.OAuthTokenEncryptor;
import com.photlas.backend.util.TokenHasher;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jws;
import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.Jwts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: Sign in with Apple のログイン API のテスト。Apple との通信は {@link FakeProviderServer} で受ける。 */
@Transactional
class AppleLoginControllerTest extends SocialLoginTestBase {

    private static final String ISSUER = "https://appleid.apple.com";
    private static final String BUNDLE_ID = "jp.photlas.app";
    private static final String APPLE_USER_ID = "000123.apple-user.0456";
    private static final String EMAIL = "relay@privaterelay.appleid.com";
    private static final String NONCE = "nonce-made-by-the-app";
    private static final String AUTHORIZATION_CODE = "apple-authorization-code";
    private static final Duration REVOKE_TIMEOUT = Duration.ofSeconds(5);

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserOAuthConnectionRepository connectionRepository;
    @Autowired
    private OAuthTokenEncryptor tokenEncryptor;
    @Autowired
    private AccountService accountService;
    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void setUp() {
        PROVIDER.reset();
        respondWithTokens(APPLE_USER_ID, "apple-refresh-1");
    }

    // ---------- ログインできる場合 ----------

    @Test
    @DisplayName("Spec#163 - 初めての人は、仮の表示名のアカウントができて、アプリの2つのトークンを受け取る")
    void testLogin_NewUser_CreatesAccount() throws Exception {
        login(identityToken().compact()).andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty())
                .andExpect(jsonPath("$.linkConfirmationRequired").value(false));

        User user = userRepository.findByEmail(EMAIL).orElseThrow();
        assertThat(user.isUsernameTemporary()).isTrue();
        assertThat(user.isEmailVerified()).isTrue();
        assertThat(user.getLanguage()).isEqualTo("ko");
        assertThat(savedRefreshToken(user)).isEqualTo("apple-refresh-1");
    }

    @Test
    @DisplayName("Spec#163 - authorization code を、Photlas の鍵で署名した値を付けて Apple に送る")
    void testLogin_SendsSignedClientSecretToApple() throws Exception {
        login(identityToken().compact()).andExpect(status().isOk());

        Map<String, String> form = PROVIDER.formsSentTo(FakeProviderServer.APPLE_TOKEN_PATH).getFirst();
        assertThat(form).containsEntry("grant_type", "authorization_code")
                .containsEntry("code", AUTHORIZATION_CODE)
                .containsEntry("client_id", BUNDLE_ID);
        assertClientSecret(form.get("client_secret"));
    }

    @Test
    @DisplayName("Spec#163 - 2回目からは同じアカウントに入り、失効に使うトークンを新しいものに替える")
    void testLogin_ExistingUser_UpdatesRefreshToken() throws Exception {
        login(identityToken().compact()).andExpect(status().isOk());
        respondWithTokens(APPLE_USER_ID, "apple-refresh-2");

        login(identityToken().compact()).andExpect(status().isOk());

        User user = userRepository.findByEmail(EMAIL).orElseThrow();
        assertThat(connectionRepository.findByUserId(user.getId())).hasSize(1);
        assertThat(savedRefreshToken(user)).isEqualTo("apple-refresh-2");
    }

    @Test
    @DisplayName("Spec#163 - clientType がなければ Web として扱い、更新用トークンは返さない")
    void testLogin_WithoutClientType_ReturnsAccessTokenOnly() throws Exception {
        Map<String, String> body = loginBody(identityToken().compact());
        body.remove("clientType");

        postJson("/api/v1/auth/apple", body).andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").doesNotExist());
    }

    @Test
    @DisplayName("Spec#163 - 2回目からのログインで Apple がメールアドレスを返さなくても、ログインできる")
    void testLogin_ExistingUserWithoutEmail_LogsIn() throws Exception {
        connectApple(saveUser(CodeConstants.ROLE_USER));

        login(identityToken().claim("email", null).claim("email_verified", null).compact())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty());
    }

    @Test
    @DisplayName("Spec#163 - 同じメールのアカウントがあるときは確認用トークンを返し、確認のあとに失効用のトークンも引き継ぐ")
    void testLogin_LinkRequired_KeepsRefreshTokenAfterConfirmation() throws Exception {
        User existing = saveUser(CodeConstants.ROLE_USER);

        String body = login(identityToken().compact()).andExpect(status().isOk())
                .andExpect(jsonPath("$.linkConfirmationRequired").value(true))
                .andExpect(jsonPath("$.provider").value("APPLE"))
                .andExpect(jsonPath("$.token").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        assertThat(connectionRepository.findByUserId(existing.getId())).isEmpty();

        postJson("/api/v1/auth/oauth2/confirm-link", Map.of("clientType", "APP",
                "token", objectMapper.readTree(body).path("linkConfirmationToken").asText()))
                .andExpect(status().isOk());

        assertThat(savedRefreshToken(existing)).isEqualTo("apple-refresh-1");
        userRepository.flush();
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM oauth_link_confirmations "
                + "WHERE user_id = ? AND refresh_token_encrypted IS NOT NULL", Integer.class, existing.getId()))
                .as("連携へ移したあとは、確認の記録に残さない").isZero();
    }

    // ---------- Apple の確認に失敗する場合 ----------

    static Stream<Arguments> invalidIdentityTokens() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair otherKey = generator.generateKeyPair();
        return Stream.of(
                Arguments.of("署名の鍵が違う", identityToken().signWith(otherKey.getPrivate(), Jwts.SIG.RS256)),
                Arguments.of("発行者が違う", identityToken().issuer("https://example.com")),
                Arguments.of("ほかのアプリ向け", identityToken().audience().single("com.example.other")),
                Arguments.of("期限切れ", identityToken().expiration(Date.from(Instant.now().minusSeconds(120)))),
                Arguments.of("期限がない", identityToken().expiration(null)),
                Arguments.of("nonce が違う", identityToken().claim("nonce", TokenHasher.sha256Hex("other"))),
                Arguments.of("nonce が元の値のまま", identityToken().claim("nonce", NONCE)),
                Arguments.of("nonce がない", identityToken().claim("nonce", null)));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidIdentityTokens")
    @DisplayName("Spec#163 - identity token が正しくないと断り、authorization code を使わない")
    void testLogin_InvalidIdentityToken_Rejected(String reason, JwtBuilder token) throws Exception {
        assertAppleLoginFailed(login(token.compact()));

        assertThat(PROVIDER.formsSentTo(FakeProviderServer.APPLE_TOKEN_PATH)).isEmpty();
    }

    @Test
    @DisplayName("Spec#163 - JWT ではない文字列も、同じエラーで断る")
    void testLogin_MalformedIdentityToken_Rejected() throws Exception {
        assertAppleLoginFailed(login("not-a-jwt"));
    }

    @Test
    @DisplayName("Spec#163 - authorization code の交換に失敗したら、ログインさせない")
    void testLogin_CodeExchangeFails_Rejected() throws Exception {
        PROVIDER.respondToAppleToken(400, "{\"error\":\"invalid_grant\"}");

        assertAppleLoginFailed(login(identityToken().compact()));
    }

    @Test
    @DisplayName("Spec#163 - 盗んだ identity token に自分の authorization code を組み合わせても、ログインできない")
    void testLogin_CodeOfAnotherAppleUser_Rejected() throws Exception {
        respondWithTokens("000999.attacker.0001", "apple-refresh-attacker");

        assertAppleLoginFailed(login(identityToken().compact()));
    }

    // ---------- Google・LINE と同じ判定 ----------

    @Test
    @DisplayName("Spec#163 - メールアドレスが確認済みかどうかは、文字列でも真偽値でも読み取れる")
    void testLogin_BooleanEmailVerified_IsAccepted() throws Exception {
        login(identityToken().claim("email_verified", true).compact()).andExpect(status().isOk());
        login(identityToken().claim("email_verified", false).compact()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OAUTH_EMAIL_NOT_VERIFIED"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"false", "missing"})
    @DisplayName("Spec#163 - Apple が確認していないメールアドレスでは、ログインさせない")
    void testLogin_UnverifiedEmail_Rejected(String emailVerified) throws Exception {
        saveUser(CodeConstants.ROLE_USER);

        login(identityToken().claim("email_verified", "missing".equals(emailVerified) ? null : emailVerified).compact())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OAUTH_EMAIL_NOT_VERIFIED"));
    }

    @Test
    @DisplayName("Spec#163 - メールアドレスがないと、エラーコードで断る")
    void testLogin_NoEmail_Rejected() throws Exception {
        login(identityToken().claim("email", null).claim("email_verified", null).compact())
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OAUTH_EMAIL_REQUIRED"));
    }

    @Test
    @DisplayName("Spec#163 - 停止中の人と管理者は、Google・LINE と同じエラーコードで断る")
    void testLogin_SuspendedOrAdmin_Rejected() throws Exception {
        User user = saveUser(CodeConstants.ROLE_SUSPENDED);
        connectApple(user);
        login(identityToken().compact()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("USER_SUSPENDED"));

        user.setRole(CodeConstants.ROLE_ADMIN);
        user.setDeletedAt(LocalDateTime.now());
        userRepository.saveAndFlush(user);
        login(identityToken().compact()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(ErrorCodes.ADMIN_APP_LOGIN_NOT_ALLOWED));
        assertThat(userRepository.findById(user.getId()).orElseThrow().getDeletedAt()).isNotNull();
    }

    // ---------- 入力チェック・失効 ----------

    @Test
    @DisplayName("Spec#163 - 必要な値がない・長すぎる要求は400にする")
    void testLogin_InvalidInput_ReturnsBadRequest() throws Exception {
        for (String field : List.of("identityToken", "authorizationCode", "nonce")) {
            Map<String, String> missing = loginBody(identityToken().compact());
            missing.remove(field);
            postJson("/api/v1/auth/apple", missing).andExpect(status().isBadRequest());

            Map<String, String> tooLong = loginBody(identityToken().compact());
            tooLong.put(field, "a".repeat(5001));
            postJson("/api/v1/auth/apple", tooLong).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR));
        }
    }

    @Test
    @DisplayName("Spec#163 - 新規登録の同意をキャンセルすると、Apple にトークンの失効を依頼する")
    void testCancelRegistration_RevokesAppleToken() throws Exception {
        login(identityToken().compact()).andExpect(status().isOk());

        accountService.cancelRegistration(EMAIL);

        Map<String, String> form = waitForRevocation();
        assertThat(form).containsEntry("token", "apple-refresh-1")
                .containsEntry("token_type_hint", "refresh_token")
                .containsEntry("client_id", BUNDLE_ID);
        assertClientSecret(form.get("client_secret"));
    }

    // ---------- 補助 ----------

    private static JwtBuilder identityToken() {
        return identityTokenOf(APPLE_USER_ID).claim("nonce", TokenHasher.sha256Hex(NONCE));
    }

    private static JwtBuilder identityTokenOf(String appleUserId) {
        return Jwts.builder()
                .header().keyId(FakeProviderServer.APPLE_KEY_ID).and()
                .issuer(ISSUER)
                .audience().single(BUNDLE_ID)
                .subject(appleUserId)
                .issuedAt(new Date())
                .expiration(Date.from(Instant.now().plus(Duration.ofMinutes(10))))
                .claim("email", EMAIL)
                .claim("email_verified", "true")
                .signWith(APPLE_SIGNING_KEY.getPrivate(), Jwts.SIG.RS256);
    }

    private static void respondWithTokens(String appleUserId, String refreshToken) {
        PROVIDER.respondToAppleToken(200, "{\"access_token\":\"apple-access\",\"token_type\":\"Bearer\","
                + "\"expires_in\":3600,\"refresh_token\":\"" + refreshToken + "\","
                + "\"id_token\":\"" + identityTokenOf(appleUserId).compact() + "\"}");
    }

    private static Map<String, String> loginBody(String identityToken) {
        return new HashMap<>(Map.of("identityToken", identityToken, "authorizationCode", AUTHORIZATION_CODE,
                "nonce", NONCE, "clientType", "APP"));
    }

    private ResultActions login(String identityToken) throws Exception {
        return postJson("/api/v1/auth/apple", loginBody(identityToken));
    }

    private ResultActions postJson(String path, Map<String, String> body) throws Exception {
        return mockMvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.ACCEPT_LANGUAGE, "ko-KR,ko;q=0.9")
                .content(objectMapper.writeValueAsString(body)));
    }

    private void assertAppleLoginFailed(ResultActions result) throws Exception {
        result.andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(ErrorCodes.APPLE_LOGIN_FAILED));
        assertThat(userRepository.findByEmail(EMAIL)).isEmpty();
    }

    private static void assertClientSecret(String clientSecret) {
        Jws<Claims> jws = Jwts.parser().verifyWith((ECPublicKey) APPLE_SECRET_KEY.getPublic())
                .build().parseSignedClaims(clientSecret);
        assertThat(jws.getHeader().getAlgorithm()).isEqualTo("ES256");
        assertThat(jws.getHeader().getKeyId()).isEqualTo(APPLE_SECRET_KEY_ID);
        assertThat(jws.getPayload().getIssuer()).isEqualTo(APPLE_TEAM_ID);
        assertThat(jws.getPayload().getSubject()).isEqualTo(BUNDLE_ID);
        assertThat(jws.getPayload().getAudience()).containsExactly(ISSUER);
    }

    private static Map<String, String> waitForRevocation() throws InterruptedException {
        Instant deadline = Instant.now().plus(REVOKE_TIMEOUT);
        while (Instant.now().isBefore(deadline)) {
            List<Map<String, String>> forms = PROVIDER.formsSentTo(FakeProviderServer.APPLE_REVOKE_PATH);
            if (!forms.isEmpty()) {
                return forms.getFirst();
            }
            Thread.sleep(50);
        }
        throw new AssertionError("Apple への失効の依頼が届かなかった");
    }

    private String savedRefreshToken(User user) {
        OAuthTokenEncryptor.Encrypted token =
                connectionRepository.findByUserId(user.getId()).getFirst().getRefreshToken();
        return tokenEncryptor.decrypt(token.ciphertext(), token.iv());
    }

    private User saveUser(int role) {
        User user = new User("appleuser", EMAIL, "hashed", role);
        user.setEmailVerified(true);
        return userRepository.saveAndFlush(user);
    }

    private void connectApple(User user) {
        UserOAuthConnection connection = new UserOAuthConnection();
        connection.setUserId(user.getId());
        connection.setProviderCode(OAuthProvider.APPLE.getCode());
        connection.setProviderUserId(APPLE_USER_ID);
        connectionRepository.saveAndFlush(connection);
    }
}
