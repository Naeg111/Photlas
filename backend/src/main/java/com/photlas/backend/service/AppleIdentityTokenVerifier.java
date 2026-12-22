package com.photlas.backend.service;

import com.photlas.backend.config.AppleLoginProperties;
import com.photlas.backend.exception.AppleLoginFailedException;
import com.photlas.backend.util.TokenHasher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimNames;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.time.Duration;
import java.util.List;
import java.util.Objects;

/** Spec#163: Apple の identity token が、Apple が Photlas のアプリ向けに作った本物かを確かめるクラス。 */
@Component
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppleIdentityTokenVerifier {

    private static final Logger logger = LoggerFactory.getLogger(AppleIdentityTokenVerifier.class);

    private static final String ISSUER = "https://appleid.apple.com";
    private static final String CLAIM_NONCE = "nonce";
    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(3);
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(5);

    private final NimbusJwtDecoder jwtDecoder;

    public AppleIdentityTokenVerifier(AppleLoginProperties properties) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(CONNECT_TIMEOUT);
        requestFactory.setReadTimeout(READ_TIMEOUT);

        jwtDecoder = NimbusJwtDecoder.withJwkSetUri(properties.baseUrl() + "/auth/keys")
                .jwsAlgorithm(SignatureAlgorithm.RS256)
                .restOperations(new RestTemplate(requestFactory))
                .build();
        jwtDecoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                new JwtIssuerValidator(ISSUER),
                new JwtClaimValidator<List<String>>(JwtClaimNames.AUD,
                        audience -> audience != null && audience.contains(properties.clientId())),
                // 標準の期限の確認は、期限のないトークンを通すので、期限があることも確かめる
                new JwtClaimValidator<>(JwtClaimNames.EXP, Objects::nonNull),
                new JwtTimestampValidator()));
    }

    /**
     * アプリから届いた identity token を確かめる。
     *
     * @param identityToken identity token
     * @param nonce         アプリが作った使い捨ての値（元の値）
     * @return 確かめた中身
     * @throws AppleLoginFailedException 正しくない場合
     */
    public Jwt verify(String identityToken, String nonce) {
        Jwt jwt = decode(identityToken);
        // ほかの場所から盗んだトークンを使えないよう、この端末のログインのために作られたことを確かめる
        if (!TokenHasher.sha256Hex(nonce).equals(jwt.getClaimAsString(CLAIM_NONCE))) {
            throw new AppleLoginFailedException("Apple の identity token の nonce が違います");
        }
        return jwt;
    }

    /**
     * 署名・発行者・宛先・期限を確かめて、中身を読む。
     *
     * @param token Apple が署名したトークン
     * @return 確かめた中身
     * @throws AppleLoginFailedException 正しくない場合
     */
    public Jwt decode(String token) {
        try {
            return jwtDecoder.decode(token);
        } catch (JwtException e) {
            // 種類で、トークンの誤り（BadJwtException など）と、Apple の鍵を取れない障害（JwtException）を見分けられる
            logger.warn("Apple のトークンの確認に失敗: type={}", e.getClass().getSimpleName());
            throw new AppleLoginFailedException("Apple のトークンを確認できませんでした", e);
        }
    }
}
