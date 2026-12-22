package com.photlas.backend.service;

import com.photlas.backend.config.AppleLoginProperties;
import com.photlas.backend.exception.AppleLoginFailedException;
import io.jsonwebtoken.Jwts;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.JwtException;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * {@link AppleIdentityTokenVerifier} が、Apple の障害と不正なトークンを見分けられることのテスト。
 * 署名・発行者・宛先・期限・nonce の確認は、AppleLoginControllerTest で API を通して確かめる。
 */
class AppleIdentityTokenVerifierTest {

    /** 何も動いていないポート。Apple の鍵を取りに行けない状態を作る */
    private static final String UNREACHABLE_URL = "http://localhost:1";

    private final AppleIdentityTokenVerifier verifier = new AppleIdentityTokenVerifier(
            new AppleLoginProperties(UNREACHABLE_URL, "jp.photlas.app", "TEAM", "KEY", ""));

    @Test
    @DisplayName("Spec#163 - Apple の鍵を取れないときは、トークンの誤りとは別の種類の原因を残して断る")
    void testDecode_KeysUnavailable_CauseIsNotBadJwt() {
        String token = Jwts.builder().subject("apple-user")
                .signWith(Jwts.SIG.RS256.keyPair().build().getPrivate(), Jwts.SIG.RS256).compact();

        assertThatThrownBy(() -> verifier.decode(token))
                .isInstanceOf(AppleLoginFailedException.class)
                .cause().isInstanceOf(JwtException.class).isNotInstanceOf(BadJwtException.class);
    }

    @Test
    @DisplayName("Spec#163 - JWT ではない文字列は、トークンの誤りを原因に残して断る")
    void testDecode_MalformedToken_CauseIsBadJwt() {
        assertThatThrownBy(() -> verifier.decode("not-a-jwt"))
                .isInstanceOf(AppleLoginFailedException.class)
                .hasCauseInstanceOf(BadJwtException.class);
    }
}
