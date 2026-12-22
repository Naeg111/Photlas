package com.photlas.backend.controller;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.support.SocialLoginTestBase;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: SNS だけで登録した人が、ログイン中にパスワードを設定する流れのテスト（SNS ログイン有効）。 */
@Transactional
class InitialPasswordControllerTest extends SocialLoginTestBase {

    private static final String SET_PASSWORD_URL = "/api/v1/auth/oauth2/set-password";
    private static final String EMAIL = "initial-password@example.com";
    private static final String PASSWORD = "NewPassword1";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserOAuthConnectionRepository connectionRepository;
    @Autowired
    private JwtService jwtService;

    private User user;

    @BeforeEach
    void setUp() {
        User newUser = new User("initialpw", EMAIL, null, CodeConstants.ROLE_USER);
        newUser.setEmailVerified(true);
        user = userRepository.saveAndFlush(newUser);
        connect(OAuthProvider.APPLE);
    }

    @Test
    @DisplayName("Spec#163 - 通行証があれば設定でき、そのパスワードでログインできる")
    void testSetPassword_WithAccessToken_CanLogIn() throws Exception {
        setPassword(PASSWORD).andExpect(status().isOk());

        mockMvc.perform(json(post("/api/v1/auth/login"),
                        "{\"email\":\"" + EMAIL + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - 通行証がなければ、SNS ログインのセッションが残っていても401にする")
    void testSetPassword_WithoutAccessToken_Unauthorized() throws Exception {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY,
                new SecurityContextImpl(new UsernamePasswordAuthenticationToken(
                        EMAIL, null, AuthorityUtils.createAuthorityList("ROLE_USER"))));

        mockMvc.perform(passwordRequest(PASSWORD)).andExpect(status().isUnauthorized());
        mockMvc.perform(passwordRequest(PASSWORD).session(session)).andExpect(status().isUnauthorized());

        assertThat(userRepository.findById(user.getId()).orElseThrow().getPasswordHash()).isNull();
    }

    @Test
    @DisplayName("Spec#163 - 本文でほかの人のメールアドレスを送っても、設定されるのは通行証の本人だけ")
    void testSetPassword_WithOtherEmailInBody_OnlyChangesSelf() throws Exception {
        User other = userRepository.saveAndFlush(
                new User("otherpw", "other-password@example.com", null, CodeConstants.ROLE_USER));

        mockMvc.perform(json(post(SET_PASSWORD_URL),
                        "{\"password\":\"" + PASSWORD + "\",\"email\":\"" + other.getEmail() + "\"}")
                        .header(HttpHeaders.AUTHORIZATION, bearer()))
                .andExpect(status().isOk());

        assertThat(userRepository.findById(other.getId()).orElseThrow().getPasswordHash()).isNull();
        assertThat(userRepository.findById(user.getId()).orElseThrow().getPasswordHash()).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - すでにパスワードがある人は、この API では変えられない")
    void testSetPassword_AlreadySet_Conflict() throws Exception {
        setPassword(PASSWORD).andExpect(status().isOk());

        setPassword("OtherPassword1").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ErrorCodes.PASSWORD_ALREADY_SET));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Short1A", "nouppercase1", "NOLOWERCASE1", "NoDigitsHere", "WithSymbol1!"})
    @DisplayName("Spec#163 - ほかのパスワード設定と同じ要件に合わなければ400にする")
    void testSetPassword_InvalidFormat_BadRequest(String password) throws Exception {
        setPassword(password).andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Spec#163 - 自分の情報で、パスワードの有無とつながっている SNS が分かる")
    void testGetMyProfile_ReturnsPasswordStateAndProviders() throws Exception {
        connect(OAuthProvider.GOOGLE);

        getMyProfile().andExpect(jsonPath("$.hasPassword").value(false))
                .andExpect(jsonPath("$.oauthProviders[*]").value(
                        Matchers.containsInAnyOrder("APPLE", "GOOGLE")));

        setPassword(PASSWORD).andExpect(status().isOk());
        getMyProfile().andExpect(jsonPath("$.hasPassword").value(true));
    }

    @Test
    @DisplayName("Spec#163 - 他人のプロフィールには、パスワードの有無とつながっている SNS を出さない")
    void testGetUserProfile_HidesPasswordStateAndProviders() throws Exception {
        mockMvc.perform(get("/api/v1/users/" + user.getId())).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("initialpw"))
                .andExpect(jsonPath("$.hasPassword").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.oauthProviders").doesNotHaveJsonPath());
    }

    private void connect(OAuthProvider provider) {
        UserOAuthConnection connection = new UserOAuthConnection();
        connection.setUserId(user.getId());
        connection.setProviderCode(provider.getCode());
        connection.setProviderUserId("initial-" + provider.name());
        connectionRepository.saveAndFlush(connection);
    }

    private ResultActions getMyProfile() throws Exception {
        return mockMvc.perform(get("/api/v1/users/me").header(HttpHeaders.AUTHORIZATION, bearer()))
                .andExpect(status().isOk());
    }

    private ResultActions setPassword(String password) throws Exception {
        return mockMvc.perform(passwordRequest(password).header(HttpHeaders.AUTHORIZATION, bearer()));
    }

    private static MockHttpServletRequestBuilder passwordRequest(String password) {
        return json(post(SET_PASSWORD_URL), "{\"password\":\"" + password + "\"}");
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String bearer() {
        return "Bearer " + jwtService.generateTokenWithRole(EMAIL, "USER");
    }
}
