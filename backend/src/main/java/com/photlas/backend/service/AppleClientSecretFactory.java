package com.photlas.backend.service;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.photlas.backend.config.AppleLoginProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;

/**
 * Spec#163: Apple との通信で Photlas を証明する値（client secret）を作るクラス。
 * 決まった文字列ではなく、Apple Developer で作った鍵で署名した、期限の短い JWT を毎回作る。
 */
@Component
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppleClientSecretFactory {

    private static final String AUDIENCE = "https://appleid.apple.com";
    private static final Duration TTL = Duration.ofMinutes(5);
    /** PEM の見出しの行と、改行（環境変数に1行で書いたときの {@code \n} という2文字を含む） */
    private static final String PEM_DECORATION = "-----[A-Z ]+-----|\\\\n|\\s";

    private final AppleLoginProperties properties;
    private final Clock clock;

    public AppleClientSecretFactory(AppleLoginProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    /**
     * client secret を作る。
     *
     * @return 署名した JWT
     * @throws IllegalStateException 鍵が設定されていない、または正しくない場合
     */
    public String create() {
        Instant now = clock.instant();
        JWSHeader header = new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(properties.keyId()).build();
        JWTClaimsSet claims = new JWTClaimsSet.Builder()
                .issuer(properties.teamId())
                .subject(properties.clientId())
                .audience(AUDIENCE)
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plus(TTL)))
                .build();
        SignedJWT clientSecret = new SignedJWT(header, claims);
        try {
            clientSecret.sign(new ECDSASigner(readPrivateKey()));
        } catch (JOSEException e) {
            throw new IllegalStateException("Apple の client secret の署名に失敗", e);
        }
        return clientSecret.serialize();
    }

    /** 鍵がなくてもほかのログインは動くよう、起動時ではなく使うときに読む。 */
    private ECPrivateKey readPrivateKey() {
        if (properties.privateKey() == null || properties.privateKey().isBlank()) {
            throw new IllegalStateException("Sign in with Apple の鍵が設定されていません");
        }
        try {
            byte[] encoded = Base64.getDecoder().decode(properties.privateKey().replaceAll(PEM_DECORATION, ""));
            return (ECPrivateKey) KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(encoded));
        } catch (IllegalArgumentException | GeneralSecurityException e) {
            throw new IllegalStateException("Sign in with Apple の鍵を読み取れません", e);
        }
    }
}
