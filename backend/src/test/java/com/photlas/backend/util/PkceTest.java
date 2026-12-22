package com.photlas.backend.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/** {@link Pkce} のテスト。 */
class PkceTest {

    /** RFC 7636 の Appendix B に載っている例 */
    private static final String VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    private static final String CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    @Test
    @DisplayName("Spec#163 - 規格（RFC 7636）の例の組み合わせだけが一致する")
    void testMatches_RfcExample() {
        assertThat(Pkce.matches(VERIFIER, CHALLENGE)).isTrue();
        assertThat(Pkce.matches(VERIFIER + "x", CHALLENGE)).isFalse();
    }

    @Test
    @DisplayName("Spec#163 - BASE64URL の43文字なら、正しい形の code_challenge とみなす")
    void testIsValidChallenge_Valid() {
        assertThat(Pkce.isValidChallenge(CHALLENGE)).isTrue();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-c",
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cMM",
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM",
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM\n"})
    @DisplayName("Spec#163 - 長さや文字が違う code_challenge は、正しくない形とみなす")
    void testIsValidChallenge_Invalid(String challenge) {
        assertThat(Pkce.isValidChallenge(challenge)).isFalse();
    }
}
