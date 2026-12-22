package com.photlas.backend.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.filter.RateLimitFilter;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.support.SocialLoginTestBase;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: アプリからの Google ログインを、開始から通行証を受け取るまで通して確かめるテスト。 */
@Transactional
class AppSocialLoginFlowTest extends SocialLoginTestBase {

    private static final String START = "/api/v1/auth/oauth2/authorization/google";
    private static final String CALLBACK = "/api/v1/auth/oauth2/callback/google";
    private static final String APP_CALLBACK = "https://photlas.jp/app/auth/callback?";
    private static final String GOOGLE_SUB = "google-sub-app";
    private static final String EMAIL = "app-social@example.com";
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
    private UserOAuthConnectionRepository connectionRepository;
    @Autowired
    private RateLimitFilter rateLimitFilter;

    private MockHttpSession session;

    @BeforeEach
    void setUp() {
        rateLimitFilter.clearCache();
        PROVIDER.reset();
        PROVIDER.setGoogleUser(GOOGLE_SUB, EMAIL);
        session = new MockHttpSession();
    }

    @Test
    @DisplayName("Spec#163 - アプリのログインは、URL に使い捨てコードだけを付けて戻り、交換で通行証を受け取る")
    void testAppLogin_ReturnsCodeAndExchanges() throws Exception {
        String redirect = finishLogin(startAppLogin());

        assertThat(redirect).startsWith(APP_CALLBACK + "code=").doesNotContain("token");
        exchange(codeOf(redirect)).andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty());
        assertThat(userRepository.findByEmail(EMAIL)).get().extracting(User::getLanguage).isEqualTo("ko");
        assertThat(session.isInvalid()).as("ブラウザ側にログイン状態を残さない").isTrue();
    }

    @Test
    @DisplayName("Spec#163 - 同じメールのアカウントがあるときは、確認用トークンを URL に出さず、交換で返す")
    void testAppLogin_LinkRequired_TokenIsNotInUrl() throws Exception {
        User existing = saveUser(CodeConstants.ROLE_USER, null);

        String redirect = finishLogin(startAppLogin());

        assertThat(redirect).startsWith(APP_CALLBACK + "code=").doesNotContain("link", "GOOGLE");
        JsonNode body = objectMapper.readTree(exchange(codeOf(redirect)).andExpect(status().isOk())
                .andExpect(jsonPath("$.linkConfirmationRequired").value(true))
                .andExpect(jsonPath("$.provider").value("GOOGLE"))
                .andReturn().getResponse().getContentAsString());
        assertThat(connectionRepository.findByUserId(existing.getId())).isEmpty();

        postJson("/api/v1/auth/oauth2/confirm-link",
                Map.of("token", body.path("linkConfirmationToken").asText(), "clientType", "APP"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty());
        assertThat(connectionRepository.findByUserId(existing.getId())).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "short", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM"})
    @DisplayName("Spec#163 - code_challenge がない・形が違うときは、ログインを始めない")
    void testAppLogin_InvalidChallenge_DoesNotStart(String challenge) throws Exception {
        mockMvc.perform(get(START).param("app", "1").param("code_challenge", challenge).session(session))
                .andExpect(status().isNotFound());
        mockMvc.perform(get(START).param("app", "1").session(session)).andExpect(status().isNotFound());

        assertThat(session.getAttributeNames().hasMoreElements()).isFalse();
    }

    @Test
    @DisplayName("Spec#163 - 停止中の人は、エラーコードを付けてアプリに戻す")
    void testAppLogin_Suspended_ReturnsErrorToApp() throws Exception {
        connectGoogle(saveUser(CodeConstants.ROLE_SUSPENDED, null));

        assertThat(finishLogin(startAppLogin())).isEqualTo(APP_CALLBACK + "error=USER_SUSPENDED");
    }

    @Test
    @DisplayName("Spec#163 - 連携済みの管理者も断り、退会済みのアカウントは戻さない")
    void testAppLogin_Admin_RejectedWithoutRecovery() throws Exception {
        User admin = saveUser(CodeConstants.ROLE_ADMIN, LocalDateTime.now());
        connectGoogle(admin);

        assertThat(finishLogin(startAppLogin()))
                .isEqualTo(APP_CALLBACK + "error=" + ErrorCodes.ADMIN_APP_LOGIN_NOT_ALLOWED);
        assertThat(userRepository.findById(admin.getId()).orElseThrow().getDeletedAt()).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - Google の画面で断られたときも、エラーをアプリに返す")
    void testAppLogin_DeniedAtProvider_ReturnsErrorToApp() throws Exception {
        String state = startAppLogin();

        String redirect = mockMvc.perform(get(CALLBACK)
                        .param("error", "access_denied").param("state", state).session(session))
                .andReturn().getResponse().getRedirectedUrl();

        assertThat(redirect).isEqualTo(APP_CALLBACK + "error=access_denied");
    }

    @Test
    @DisplayName("Spec#163 - 途中でやめたアプリのログインのあとでも、Web のログインは今までどおり動く")
    void testWebLogin_AfterAbandonedAppLogin_Unchanged() throws Exception {
        startAppLogin();
        String state = stateOf(mockMvc.perform(get(START).session(session)));

        assertThat(finishLogin(state)).startsWith("https://photlas.jp/oauth/callback#access_token=");
        assertThat(session.isInvalid()).isFalse();
    }

    private String startAppLogin() throws Exception {
        return stateOf(mockMvc.perform(get(START).session(session)
                .param("app", "1").param("code_challenge", CHALLENGE).param("lang", "ko")));
    }

    private static String stateOf(ResultActions start) throws Exception {
        String location = start.andExpect(status().is3xxRedirection()).andReturn().getResponse().getRedirectedUrl();
        String state = UriComponentsBuilder.fromUri(URI.create(location)).build().getQueryParams().getFirst("state");
        return URLDecoder.decode(state, StandardCharsets.UTF_8);
    }

    private String finishLogin(String state) throws Exception {
        return mockMvc.perform(get(CALLBACK).param("code", "google-code").param("state", state).session(session))
                .andExpect(status().is3xxRedirection())
                .andReturn().getResponse().getRedirectedUrl();
    }

    private static String codeOf(String redirect) {
        return UriComponentsBuilder.fromUriString(redirect).build().getQueryParams().getFirst("code");
    }

    private ResultActions exchange(String code) throws Exception {
        return postJson("/api/v1/auth/exchange",
                Map.of("code", code, "codeVerifier", VERIFIER, "clientType", "APP"));
    }

    private ResultActions postJson(String path, Map<String, String> body) throws Exception {
        return mockMvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(body)));
    }

    private User saveUser(int role, LocalDateTime deletedAt) {
        User user = new User("appsocial", EMAIL, "hashed", role);
        user.setEmailVerified(true);
        user.setDeletedAt(deletedAt);
        return userRepository.saveAndFlush(user);
    }

    private void connectGoogle(User user) {
        UserOAuthConnection connection = new UserOAuthConnection();
        connection.setUserId(user.getId());
        connection.setProviderCode(OAuthProvider.GOOGLE.getCode());
        connection.setProviderUserId(GOOGLE_SUB);
        connectionRepository.saveAndFlush(connection);
    }
}
