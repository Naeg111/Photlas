package com.photlas.backend.validation;

import com.photlas.backend.dto.CreatePhotoRequest;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#165: 撮影場所の出どころと信頼度のバリデーション（@ValidLocationSource）のテスト
 */
public class LocationSourceValidatorTest {

    private Validator validator;

    @BeforeEach
    void setUp() {
        validator = Validation.buildDefaultValidatorFactory().getValidator();
    }

    /** エラーになった項目の名前を返す。 */
    private List<String> invalidFields(Integer locationSource, Integer locationConfidence) {
        CreatePhotoRequest request = new CreatePhotoRequest();
        request.setS3ObjectKey("uploads/1/00000000-0000-0000-0000-000000000000.jpg");
        request.setTakenAt("2025-11-11T14:30:00");
        request.setLatitude(new BigDecimal("35.6"));
        request.setLongitude(new BigDecimal("139.7"));
        request.setCategories(List.of("自然風景"));
        request.setLocationSource(locationSource);
        request.setLocationConfidence(locationConfidence);
        return validator.validate(request).stream().map(v -> v.getPropertyPath().toString()).toList();
    }

    @Test
    @DisplayName("Spec#165 - 出どころも信頼度もない場合は受け付ける（更新前の画面からの投稿）")
    void testBothMissing() {
        assertThat(invalidFields(null, null)).isEmpty();
    }

    @ParameterizedTest(name = "source = {0}")
    @ValueSource(ints = {1501, 1503})
    @DisplayName("Spec#165 - GPS と手動の写真は、信頼度なしで受け付ける")
    void testSourceWithoutConfidence(int locationSource) {
        assertThat(invalidFields(locationSource, null)).isEmpty();
    }

    @ParameterizedTest(name = "confidence = {0}")
    @ValueSource(ints = {1801, 1802, 1803})
    @DisplayName("Spec#165 - 照合で決めた写真は、知っている信頼度とともに受け付ける")
    void testMatchedWithConfidence(int locationConfidence) {
        assertThat(invalidFields(1502, locationConfidence)).isEmpty();
    }

    @ParameterizedTest(name = "source = {0}")
    @ValueSource(ints = {1500, 1504, 0})
    @DisplayName("Spec#165 - 知らない出どころは受け付けない")
    void testUnknownSource(int locationSource) {
        assertThat(invalidFields(locationSource, null)).containsExactly("locationSource");
    }

    @Test
    @DisplayName("Spec#165 - 照合で決めた写真に信頼度がない場合は受け付けない")
    void testMatchedWithoutConfidence() {
        assertThat(invalidFields(1502, null)).containsExactly("locationConfidence");
    }

    @ParameterizedTest(name = "confidence = {0}")
    @ValueSource(ints = {1800, 1804, 1701, 0})
    @DisplayName("Spec#165 - 知らない信頼度は受け付けない")
    void testUnknownConfidence(int locationConfidence) {
        assertThat(invalidFields(1502, locationConfidence)).containsExactly("locationConfidence");
    }

    @Test
    @DisplayName("Spec#165 - 照合で決めた写真でなければ、信頼度を受け付けない")
    void testConfidenceForOtherSources() {
        assertThat(invalidFields(1501, 1801)).containsExactly("locationConfidence");
        assertThat(invalidFields(1503, 1801)).containsExactly("locationConfidence");
        assertThat(invalidFields(null, 1801)).containsExactly("locationConfidence");
    }
}
