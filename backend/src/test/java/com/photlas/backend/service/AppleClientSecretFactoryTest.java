package com.photlas.backend.service;

import com.nimbusds.jose.crypto.ECDSAVerifier;
import com.nimbusds.jwt.SignedJWT;
import com.photlas.backend.config.AppleLoginProperties;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** {@link AppleClientSecretFactory} のテスト。 */
class AppleClientSecretFactoryTest {

    private static final Instant NOW = Instant.parse("2026-12-22T00:00:00Z");

    @Test
    @DisplayName("Spec#163 - 環境変数に1行で書いた鍵（改行を \\n と書いたもの）でも、5分で切れる署名を作れる")
    void testCreate_SingleLineKey_SignsShortLivedToken() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(256);
        KeyPair keyPair = generator.generateKeyPair();
        String singleLineKey = "-----BEGIN PRIVATE KEY-----\\n"
                + Base64.getEncoder().encodeToString(keyPair.getPrivate().getEncoded())
                + "\\n-----END PRIVATE KEY-----\\n";

        SignedJWT clientSecret = SignedJWT.parse(factoryWith(singleLineKey).create());

        assertThat(clientSecret.verify(new ECDSAVerifier((ECPublicKey) keyPair.getPublic()))).isTrue();
        assertThat(clientSecret.getJWTClaimsSet().getExpirationTime())
                .isEqualTo(NOW.plus(Duration.ofMinutes(5)));
        assertThat(clientSecret.getPayload().toString())
                .as("Apple の説明に合わせて、宛先は配列ではなく文字列で送る")
                .contains("\"aud\":\"https://appleid.apple.com\"");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"not-a-key", "bm90LWEta2V5"})
    @DisplayName("Spec#163 - 鍵がない・正しくないときは、鍵の中身を出さずにエラーにする")
    void testCreate_InvalidKey_Throws(String privateKey) {
        assertThatThrownBy(() -> factoryWith(privateKey).create())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("Sign in with Apple の鍵")
                .hasMessageNotContaining("bm90LWEta2V5");
    }

    private static AppleClientSecretFactory factoryWith(String privateKey) {
        return new AppleClientSecretFactory(
                new AppleLoginProperties("https://appleid.apple.com", "jp.photlas.app", "TEAM", "KEY", privateKey),
                Clock.fixed(NOW, ZoneOffset.UTC));
    }
}
