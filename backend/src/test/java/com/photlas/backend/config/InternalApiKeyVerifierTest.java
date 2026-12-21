package com.photlas.backend.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Spec#162 - 内部用の API の鍵の確認のテスト */
class InternalApiKeyVerifierTest {

    @Test
    @DisplayName("Spec#162 - 正しい鍵だけを認める")
    void testIsValid_MatchesOnlyCorrectKey() {
        InternalApiKeyVerifier verifier = new InternalApiKeyVerifier("correct-key");

        assertThat(verifier.isValid("correct-key")).isTrue();
        assertThat(verifier.isValid("correct-kez")).isFalse();
        assertThat(verifier.isValid("correct-key-long")).isFalse();
        assertThat(verifier.isValid("")).isFalse();
        assertThat(verifier.isValid(null)).isFalse();
    }

    @Test
    @DisplayName("Spec#162 - 鍵の設定が空のときは、空の鍵も認めない")
    void testIsValid_EmptyConfiguration_RejectsEverything() {
        InternalApiKeyVerifier verifier = new InternalApiKeyVerifier("");

        assertThat(verifier.isValid("")).isFalse();
        assertThat(verifier.isValid("anything")).isFalse();
    }
}
