package com.photlas.backend.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/** Spec#163: 確認コードの期限と、画面の文言に書いた「10分」がずれないよう突き合わせるテスト。 */
class PasswordSetupCodeWordingTest {

    /** Gradle はテストを backend ディレクトリで実行する */
    private static final Path LOCALES_DIR = Path.of("..", "frontend", "src", "i18n", "locales");
    /** 「10分」「10 minutes」「10분」のように、数字のあとに「分」が続く形。メールの文言は EmailTemplateServiceTest で確かめる */
    static final String LIFETIME_PATTERN =
            "(?<!\\d)" + PasswordSetupCodeService.CODE_LIFETIME.toMinutes() + " ?(分|minutes|분)";

    @ParameterizedTest
    @ValueSource(strings = {"ja", "en", "ko", "zh-CN", "zh-TW"})
    @DisplayName("Spec#163 - 画面の文言の有効期限が、実際の期限と同じ")
    void screenWordingMatchesLifetime(String language) throws IOException {
        String wording = new ObjectMapper().readTree(LOCALES_DIR.resolve(language + ".json").toFile())
                .path("settings").path("passwordCodeSent").asText();

        assertThat(wording).containsPattern(LIFETIME_PATTERN);
    }
}
