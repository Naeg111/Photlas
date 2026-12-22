package com.photlas.backend.support;

import com.photlas.backend.service.EmailService;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/**
 * SNS ログインを有効にしたテストの土台。設定が同じテストは Spring の起動を使い回せるので、
 * SNS ログインを有効にするテストは、設定を個別に書かずにこのクラスを継承する。
 */
@SpringBootTest(properties = {
        "photlas.oauth.enabled=true",
        // Google（ダミーの値。テストでは本物の Google につながない）
        "spring.security.oauth2.client.registration.google.client-id=dummy-google-id",
        "spring.security.oauth2.client.registration.google.client-secret=dummy-google-secret",
        "spring.security.oauth2.client.registration.google.scope=email",
        "spring.security.oauth2.client.registration.google.redirect-uri={baseUrl}/api/v1/auth/oauth2/callback/google",
        // LINE（ダミーの値。Spring Boot に組み込まれていないので、接続先も書く）
        "spring.security.oauth2.client.registration.line.client-id=dummy-line-id",
        "spring.security.oauth2.client.registration.line.client-secret=dummy-line-secret",
        "spring.security.oauth2.client.registration.line.scope=profile,openid,email",
        "spring.security.oauth2.client.registration.line.authorization-grant-type=authorization_code",
        "spring.security.oauth2.client.registration.line.redirect-uri={baseUrl}/api/v1/auth/oauth2/callback/line",
        "spring.security.oauth2.client.registration.line.client-authentication-method=client_secret_post",
        "spring.security.oauth2.client.provider.line.authorization-uri=https://access.line.me/oauth2/v2.1/authorize",
        "spring.security.oauth2.client.provider.line.token-uri=https://api.line.me/oauth2/v2.1/token",
        "spring.security.oauth2.client.provider.line.user-info-uri=https://api.line.me/v2/profile",
        "spring.security.oauth2.client.provider.line.user-name-attribute=userId",
        "apple.login.team-id=" + SocialLoginTestBase.APPLE_TEAM_ID,
        "apple.login.key-id=" + SocialLoginTestBase.APPLE_SECRET_KEY_ID
})
@ActiveProfiles("test")
@AutoConfigureMockMvc
public abstract class SocialLoginTestBase {

    protected static final String APPLE_TEAM_ID = "TESTTEAM01";
    protected static final String APPLE_SECRET_KEY_ID = "TESTKEY001";

    /** Apple が identity token に署名する鍵の代わり */
    protected static final KeyPair APPLE_SIGNING_KEY = generateKeyPair("RSA", 2048);
    /** Photlas が Apple との通信で使う鍵（.p8）の代わり */
    protected static final KeyPair APPLE_SECRET_KEY = generateKeyPair("EC", 256);
    protected static final FakeProviderServer PROVIDER = new FakeProviderServer(APPLE_SIGNING_KEY);

    /** 差し替える部品が違うと Spring の起動を使い回せなくなるため、使わないテストの分もここで差し替える */
    @MockitoBean
    protected EmailService emailService;

    @DynamicPropertySource
    static void providerProperties(DynamicPropertyRegistry registry) {
        String google = "spring.security.oauth2.client.provider.google.";
        registry.add(google + "token-uri", () -> PROVIDER.url() + FakeProviderServer.GOOGLE_TOKEN_PATH);
        registry.add(google + "user-info-uri", () -> PROVIDER.url() + FakeProviderServer.GOOGLE_USER_INFO_PATH);
        registry.add("apple.login.base-url", PROVIDER::url);
        registry.add("apple.login.private-key", () -> "-----BEGIN PRIVATE KEY-----\n"
                + Base64.getMimeEncoder().encodeToString(APPLE_SECRET_KEY.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----");
    }

    private static KeyPair generateKeyPair(String algorithm, int size) {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(algorithm);
            generator.initialize(size);
            return generator.generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
