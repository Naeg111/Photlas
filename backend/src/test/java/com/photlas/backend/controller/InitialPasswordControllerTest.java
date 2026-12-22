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
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Spec#163: SNS だけで登録した人が、ログイン中にパスワードを設定する流れのテスト（SNS ログイン有効）。 */
@Transactional
class InitialPasswordControllerTest extends SocialLoginTestBase {

    private static final String SET_PASSWORD_URL = "/api/v1/auth/oauth2/set-password";
    private static final String SEND_CODE_URL = "/api/v1/auth/oauth2/password-code";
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
    @Autowired
    private JdbcTemplate jdbcTemplate;

    private User user;

    @BeforeEach
    void setUp() {
        user = saveUser("initialpw", EMAIL);
        connect(OAuthProvider.APPLE);
    }

    @Test
    @DisplayName("Spec#163 - メールに届いた確認コードを入れると設定でき、そのパスワードでログインできる")
    void testSetPassword_WithMailedCode_CanLogIn() throws Exception {
        setPassword(PASSWORD, requestCode()).andExpect(status().isOk());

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

        String code = requestCode();

        mockMvc.perform(post(SEND_CODE_URL)).andExpect(status().isUnauthorized());
        mockMvc.perform(post(SEND_CODE_URL).session(session)).andExpect(status().isUnauthorized());
        mockMvc.perform(passwordRequest(PASSWORD, code)).andExpect(status().isUnauthorized());
        mockMvc.perform(passwordRequest(PASSWORD, code).session(session)).andExpect(status().isUnauthorized());

        verify(emailService, times(1)).send(any(), any(), any());
        assertThat(userRepository.findById(user.getId()).orElseThrow().getPasswordHash()).isNull();
    }

    @Test
    @DisplayName("Spec#163 - 本文でほかの人のメールアドレスを送っても、設定されるのは通行証の本人だけ")
    void testSetPassword_WithOtherEmailInBody_OnlyChangesSelf() throws Exception {
        User other = saveUser("otherpw", "other-password@example.com");
        String code = requestCode();

        mockMvc.perform(json(post(SET_PASSWORD_URL), "{\"password\":\"" + PASSWORD + "\",\"code\":\"" + code
                        + "\",\"email\":\"" + other.getEmail() + "\"}")
                        .header(HttpHeaders.AUTHORIZATION, bearer()))
                .andExpect(status().isOk());

        assertThat(hasPassword(other)).isFalse();
        assertThat(hasPassword(user)).isTrue();
    }

    @Test
    @DisplayName("Spec#163 - 確認コードが違えば設定できず、正しいコードを入れ直せば設定できる")
    void testSetPassword_WrongCode_CanRetry() throws Exception {
        String code = requestCode();

        assertCodeRejected(wrongCode(code));

        assertThat(hasPassword(user)).isFalse();
        setPassword(PASSWORD, code).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - 5回間違えたら、正しい確認コードでも設定できない")
    void testSetPassword_TooManyFailures_CodeIsInvalidated() throws Exception {
        String code = requestCode();

        for (int i = 0; i < 5; i++) {
            assertCodeRejected(wrongCode(code));
        }

        assertCodeRejected(code);
        // 送り直せば、また設定できる
        setPassword(PASSWORD, requestCode()).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - 期限の過ぎた確認コードでは設定できない")
    void testSetPassword_ExpiredCode_Rejected() throws Exception {
        String code = requestCode();
        jdbcTemplate.update("UPDATE password_setup_codes SET expires_at = expires_at - INTERVAL '10 minutes'"
                + " WHERE user_id = ?", user.getId());

        assertCodeRejected(code);
    }

    @Test
    @DisplayName("Spec#163 - 送り直すと、前の確認コードは使えなくなる")
    void testSendCode_Again_InvalidatesPreviousCode() throws Exception {
        String firstCode = requestCode();
        String secondCode = requestCode();
        // 100万分の1で同じコードになるため、そのときは送り直す
        while (secondCode.equals(firstCode)) {
            secondCode = requestCode();
        }

        assertCodeRejected(firstCode);
        setPassword(PASSWORD, secondCode).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - ほかの人に届いた確認コードでも、コードを送っていないときも、設定できない")
    void testSetPassword_WithoutOwnCode_Rejected() throws Exception {
        saveUser("otherpw", "other-password@example.com");
        String otherCode = requestCode("other-password@example.com");

        assertCodeRejected(otherCode);
    }

    @Test
    @DisplayName("Spec#163 - 確認コードは生の値を保存しない")
    void testSendCode_StoresOnlyHash() throws Exception {
        String code = requestCode();

        assertThat(jdbcTemplate.queryForObject(
                "SELECT code_hash FROM password_setup_codes WHERE user_id = ?", String.class, user.getId()))
                .startsWith("$2").doesNotContain(code);
    }

    @Test
    @DisplayName("Spec#163 - 確認コードを送れるのは24時間で10回まで。超えたら429にし、送らない")
    void testSendCode_DailyLimit_Rejected() throws Exception {
        for (int i = 0; i < 10; i++) {
            sendCode(EMAIL).andExpect(status().isOk());
        }

        sendCode(EMAIL).andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value(ErrorCodes.PASSWORD_CODE_QUOTA_EXCEEDED));
        verify(emailService, times(10)).send(any(), any(), any());
    }

    @Test
    @DisplayName("Spec#163 - メールを送れなかったコードは残さず、24時間の回数にも数えない")
    void testSendCode_MailFailure_IsCancelled() throws Exception {
        doThrow(new MailSendException("SMTP error")).when(emailService).send(any(), any(), any());
        for (int i = 0; i < 10; i++) {
            sendCode(EMAIL).andExpect(status().isInternalServerError());
        }
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM password_setup_codes WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();

        doNothing().when(emailService).send(any(), any(), any());
        sendCode(EMAIL).andExpect(status().isOk());
    }

    @Test
    @DisplayName("Spec#163 - すでにパスワードがある人は、この API では変えられない")
    void testSetPassword_AlreadySet_Conflict() throws Exception {
        String code = requestCode();
        setPassword(PASSWORD, code).andExpect(status().isOk());

        setPassword("OtherPassword1", code).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ErrorCodes.PASSWORD_ALREADY_SET));
        sendCode(EMAIL).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ErrorCodes.PASSWORD_ALREADY_SET));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Short1A", "nouppercase1", "NOLOWERCASE1", "NoDigitsHere", "WithSymbol1!"})
    @DisplayName("Spec#163 - ほかのパスワード設定と同じ要件に合わなければ400にする")
    void testSetPassword_InvalidFormat_BadRequest(String password) throws Exception {
        setPassword(password, requestCode()).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "12345", "1234567", "12345a", "１２３４５６"})
    @DisplayName("Spec#163 - 確認コードが数字6桁でなければ400にする")
    void testSetPassword_MalformedCode_BadRequest(String code) throws Exception {
        setPassword(PASSWORD, code).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.VALIDATION_ERROR));
    }

    @Test
    @DisplayName("Spec#163 - 自分の情報で、パスワードの有無とつながっている SNS が分かる")
    void testGetMyProfile_ReturnsPasswordStateAndProviders() throws Exception {
        connect(OAuthProvider.GOOGLE);

        getMyProfile().andExpect(jsonPath("$.hasPassword").value(false))
                .andExpect(jsonPath("$.oauthProviders[*]").value(
                        Matchers.containsInAnyOrder("APPLE", "GOOGLE")));

        setPassword(PASSWORD, requestCode()).andExpect(status().isOk());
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

    private User saveUser(String username, String email) {
        User newUser = new User(username, email, null, CodeConstants.ROLE_USER);
        newUser.setEmailVerified(true);
        return userRepository.saveAndFlush(newUser);
    }

    private boolean hasPassword(User target) {
        return userRepository.findById(target.getId()).orElseThrow().getPasswordHash() != null;
    }

    private String requestCode() throws Exception {
        return requestCode(EMAIL);
    }

    /** 確認コードを送ってもらい、届いたメールの本文からコードを読む。 */
    private String requestCode(String email) throws Exception {
        sendCode(email).andExpect(status().isOk());
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(emailService, atLeastOnce()).send(eq(email), contains("確認コード"), body.capture());
        Matcher matcher = Pattern.compile("(?m)^\\d{6}$").matcher(body.getValue());
        assertThat(matcher.find()).as("本文に6桁のコードがある").isTrue();
        return matcher.group();
    }

    private ResultActions sendCode(String email) throws Exception {
        return mockMvc.perform(post(SEND_CODE_URL).header(HttpHeaders.AUTHORIZATION, bearer(email)));
    }

    /** 最後の1桁だけが違うコードを作る。 */
    private static String wrongCode(String code) {
        char last = code.charAt(5);
        return code.substring(0, 5) + (last == '9' ? '0' : (char) (last + 1));
    }

    private void assertCodeRejected(String code) throws Exception {
        setPassword(PASSWORD, code).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(ErrorCodes.PASSWORD_CODE_INVALID));
    }

    private ResultActions setPassword(String password, String code) throws Exception {
        return mockMvc.perform(passwordRequest(password, code).header(HttpHeaders.AUTHORIZATION, bearer()));
    }

    private static MockHttpServletRequestBuilder passwordRequest(String password, String code) {
        return json(post(SET_PASSWORD_URL), "{\"password\":\"" + password + "\",\"code\":\"" + code + "\"}");
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String bearer() {
        return bearer(EMAIL);
    }

    private String bearer(String email) {
        return "Bearer " + jwtService.generateTokenWithRole(email, "USER");
    }
}
