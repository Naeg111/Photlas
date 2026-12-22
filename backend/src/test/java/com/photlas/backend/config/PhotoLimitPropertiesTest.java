package com.photlas.backend.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PropertiesLoaderUtils;

import java.io.IOException;
import java.util.Properties;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#162 - 各環境の設定ファイルに書いた、写真関係の上限の値のテスト。
 * テスト用の設定は値を上書きしているため、本番などの値はファイルを直接読んで確かめる。
 */
class PhotoLimitPropertiesTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "application.properties",
            "application-docker.properties",
            "application-staging.properties",
            "application-prod.properties"
    })
    @DisplayName("Spec#162 - 1分あたり150回、24時間で投稿100枚・解析150回・アップロード URL 150回、プロフィール画像の変更1回・URL 5回")
    void testPhotoLimits(String fileName) throws IOException {
        Properties properties = PropertiesLoaderUtils.loadProperties(new ClassPathResource(fileName));

        assertThat(properties.getProperty("rate-limit.photo")).isEqualTo("150");
        assertThat(properties.getProperty("photo-quota.posts-per-24h")).isEqualTo("100");
        assertThat(properties.getProperty("photo-quota.analyzes-per-24h")).isEqualTo("150");
        assertThat(properties.getProperty("photo-quota.upload-urls-per-24h")).isEqualTo("150");
        assertThat(properties.getProperty("photo-quota.profile-image-changes-per-24h")).isEqualTo("1");
        assertThat(properties.getProperty("photo-quota.profile-image-upload-urls-per-24h")).isEqualTo("5");
    }
}
