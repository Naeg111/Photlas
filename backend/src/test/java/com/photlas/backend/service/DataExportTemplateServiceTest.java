package com.photlas.backend.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.time.ZoneId;
import java.time.ZonedDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#108 §4.19 / §4.12 - README.md と通知メールの多言語テンプレート読み込みのテスト。
 *
 * 要件:
 *   - README.md は 5 言語（ja / en / ko / zh / th）すべてで生成できる
 *   - README.md にはユーザー名・エクスポート日時のプレースホルダが埋め込まれる
 *   - エクスポート日時はユーザー言語のタイムゾーン表示で出力される
 *   - 通知メールの件名・本文も 5 言語に対応する
 *   - 未対応言語の場合は en（フォールバック）が使われる
 */
@SpringBootTest
@ActiveProfiles("test")
class DataExportTemplateServiceTest {

    @Autowired
    private DataExportTemplateService dataExportTemplateService;

    private static final ZonedDateTime EXPORTED_AT_UTC =
            ZonedDateTime.of(2026, 5, 3, 5, 30, 0, 0, ZoneId.of("UTC"));

    @Test
    @DisplayName("Spec#108 - README.md が日本語で生成される")
    void renderReadmeJa() {
        String readme = dataExportTemplateService.renderReadme("ja", "苗木", EXPORTED_AT_UTC);

        assertThat(readme).contains("Photlas");
        assertThat(readme).contains("エクスポート");
        assertThat(readme).contains("苗木");
        // ja のタイムゾーン JST で出力される（UTC 05:30 → JST 14:30）
        assertThat(readme).contains("14:30");
        assertThat(readme).contains("JST");
    }

    @Test
    @DisplayName("Spec#108 - README.md が英語で生成される")
    void renderReadmeEn() {
        String readme = dataExportTemplateService.renderReadme("en", "naegi", EXPORTED_AT_UTC);

        assertThat(readme).contains("Photlas");
        assertThat(readme).contains("Export");
        assertThat(readme).contains("naegi");
        assertThat(readme).contains("UTC");
    }

    @Test
    @DisplayName("Spec#108 - README.md が韓国語で生成される")
    void renderReadmeKo() {
        String readme = dataExportTemplateService.renderReadme("ko", "naegi", EXPORTED_AT_UTC);
        assertThat(readme).contains("Photlas");
        assertThat(readme).contains("naegi");
        assertThat(readme).contains("KST");
    }

    @Test
    @DisplayName("Spec#108 - README.md が中国語で生成される")
    void renderReadmeZh() {
        String readme = dataExportTemplateService.renderReadme("zh", "naegi", EXPORTED_AT_UTC);
        assertThat(readme).contains("Photlas");
        assertThat(readme).contains("naegi");
        assertThat(readme).contains("CST");
    }

    @Test
    @DisplayName("Spec#108 - README.md がタイ語で生成される")
    void renderReadmeTh() {
        String readme = dataExportTemplateService.renderReadme("th", "naegi", EXPORTED_AT_UTC);
        assertThat(readme).contains("Photlas");
        assertThat(readme).contains("naegi");
        assertThat(readme).contains("ICT");
    }

    @Test
    @DisplayName("Spec#108 - 未対応言語は en にフォールバック")
    void renderReadmeUnknownFallsBackToEn() {
        String fallback = dataExportTemplateService.renderReadme("fr", "naegi", EXPORTED_AT_UTC);
        String englishReadme = dataExportTemplateService.renderReadme("en", "naegi", EXPORTED_AT_UTC);
        assertThat(fallback).isEqualTo(englishReadme);
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"ja", "en", "ko", "zh-CN", "zh-TW", "th"})
    @DisplayName("Spec#161 - README.md に、撮影日時のオフセットの意味と出どころのコードの説明がある")
    void readmeExplainsShotAtOffset(String language) {
        String readme = dataExportTemplateService.renderReadme(language, "naegi", EXPORTED_AT_UTC);

        assertThat(readme)
                .contains("`shotAt`")
                .contains("`shotAtOffsetMinutes`")
                .contains("`shotAtOffsetSource`")
                .contains("`540`")
                .contains("`1601`")
                .contains("`1602`");
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"ja", "en", "ko", "zh-CN", "zh-TW", "th"})
    @DisplayName("Spec#165 - README.md に、撮影場所の出どころと信頼度の意味とコードの説明がある")
    void readmeExplainsLocationSource(String language) {
        String readme = dataExportTemplateService.renderReadme(language, "naegi", EXPORTED_AT_UTC);

        assertThat(readme)
                .contains("`locationSource`")
                .contains("`1501`", "`1502`", "`1503`")
                .contains("`locationConfidence`")
                .contains("`1801`", "`1802`", "`1803`");
    }

    @Test
    @DisplayName("Spec#161 - 繁体字の README.md は、簡体字ではなく繁体字で書かれている")
    void traditionalChineseReadmeIsNotSimplified() {
        String readme = dataExportTemplateService.renderReadme("zh-TW", "naegi", EXPORTED_AT_UTC);

        assertThat(readme).contains("匯出").contains("檔案").contains("拍攝");
        // 簡体字にしかない字が残っていないこと
        assertThat(readme).doesNotContainPattern("[导压缩关据将为这个时间显区实应项说详个户权规还]");
    }

    @Test
    @DisplayName("Spec#108 - 通知メール件名が 5 言語で生成される")
    void emailSubjectIsLocalized() {
        assertThat(dataExportTemplateService.renderEmailSubject("ja"))
                .contains("Photlas").contains("エクスポート");
        assertThat(dataExportTemplateService.renderEmailSubject("en"))
                .contains("Photlas").contains("Export");
        assertThat(dataExportTemplateService.renderEmailSubject("ko"))
                .contains("Photlas");
        assertThat(dataExportTemplateService.renderEmailSubject("zh"))
                .contains("Photlas");
        assertThat(dataExportTemplateService.renderEmailSubject("th"))
                .contains("Photlas");
    }

    @Test
    @DisplayName("Spec#108 - 通知メール本文に IP / User-Agent / 完了日時が含まれる")
    void emailBodyContainsRequestInfo() {
        String body = dataExportTemplateService.renderEmailBody(
                "ja", "苗木", EXPORTED_AT_UTC, "192.0.2.1", "Mozilla/5.0");

        assertThat(body).contains("苗木");
        assertThat(body).contains("192.0.2.1");
        assertThat(body).contains("Mozilla/5.0");
        assertThat(body).contains("14:30"); // JST 表記
        assertThat(body).contains("JST");
        // 乗っ取り検知の文言（support 案内）が含まれる
        assertThat(body).contains("support@photlas.jp");
    }

    @Test
    @DisplayName("Spec#108 - 通知メール本文も未対応言語は en にフォールバック")
    void emailBodyUnknownFallsBackToEn() {
        String fallback = dataExportTemplateService.renderEmailBody(
                "fr", "naegi", EXPORTED_AT_UTC, "192.0.2.1", "Mozilla/5.0");
        String english = dataExportTemplateService.renderEmailBody(
                "en", "naegi", EXPORTED_AT_UTC, "192.0.2.1", "Mozilla/5.0");
        assertThat(fallback).isEqualTo(english);
    }
}
