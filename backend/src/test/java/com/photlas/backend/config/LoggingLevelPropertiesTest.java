package com.photlas.backend.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.boot.logging.LogLevel;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#179 - 公開する環境のログに、秘密の値が残らないことのテスト。
 * 共通の設定（application.properties）は開発用に細かいログを出すため、環境ごとの設定と重ねた結果で確かめる。
 */
class LoggingLevelPropertiesTest {

    private static final LogLevel[] SAFE_LEVELS = {LogLevel.INFO, LogLevel.WARN, LogLevel.ERROR, LogLevel.OFF};

    @ParameterizedTest
    @ValueSource(strings = {"prod", "staging"})
    @DisplayName("Spec#179 - 認証のログに、URL に付いたトークンやログイン用トークンを出さない")
    void testSecurityLogLevel_DoesNotExposeTokens(String profile) {
        assertThat(resolveLogLevel(profile, "org.springframework.security")).isIn((Object[]) SAFE_LEVELS);
    }

    @ParameterizedTest
    @ValueSource(strings = {"prod", "staging"})
    @DisplayName("Spec#179 - SQL に渡す値をログに出さない")
    void testSqlParameterLogLevel_DoesNotExposeValues(String profile) {
        assertThat(resolveLogLevel(profile, "org.hibernate.type.descriptor.sql.BasicBinder"))
                .isIn((Object[]) SAFE_LEVELS);
    }

    private static LogLevel resolveLogLevel(String profile, String loggerName) {
        // テストの実行時は test プロファイルがシステムプロパティで有効になっていて、その設定が重なると
        // 本番の値を確かめられない。システムプロパティを読まない環境を使う。
        MockEnvironment environment = new MockEnvironment();
        ConfigDataEnvironmentPostProcessor.applyTo(environment, null, null, profile);
        return environment.getProperty("logging.level." + loggerName, LogLevel.class);
    }
}
