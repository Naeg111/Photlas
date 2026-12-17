package com.photlas.backend.validation;

import com.photlas.backend.dto.CreatePhotoRequest;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#161: 撮影日時の UTC オフセットのバリデーション（@ValidTakenAtOffset）のテスト
 */
public class TakenAtOffsetValidatorTest {

    private Validator validator;

    @BeforeEach
    void setUp() {
        validator = Validation.buildDefaultValidatorFactory().getValidator();
    }

    /** エラーになった項目の名前を返す。 */
    private List<String> invalidFields(Integer offsetMinutes, Integer offsetSource) {
        CreatePhotoRequest request = new CreatePhotoRequest();
        request.setS3ObjectKey("uploads/1/00000000-0000-0000-0000-000000000000.jpg");
        request.setTakenAt("2025-11-11T14:30:00");
        request.setLatitude(new BigDecimal("35.6"));
        request.setLongitude(new BigDecimal("139.7"));
        request.setCategories(List.of("自然風景"));
        request.setTakenAtOffsetMinutes(offsetMinutes);
        request.setTakenAtOffsetSource(offsetSource);
        return validator.validate(request).stream().map(v -> v.getPropertyPath().toString()).toList();
    }

    @ParameterizedTest(name = "offset = {0}, source = {1}")
    @CsvSource({"-720, 1601", "840, 1602", "0, 1601", "345, 1601"})
    @DisplayName("Spec#161 - 範囲内の15分の倍数と、知っている出どころの組は受け付ける")
    void testValidOffset(int offsetMinutes, int offsetSource) {
        assertThat(invalidFields(offsetMinutes, offsetSource)).isEmpty();
    }

    @Test
    @DisplayName("Spec#161 - 両方ない場合は受け付ける")
    void testBothMissing() {
        assertThat(invalidFields(null, null)).isEmpty();
    }

    @Test
    @DisplayName("Spec#161 - 片方だけの場合は、足りない項目のエラーにする")
    void testOnlyOneIsSent() {
        assertThat(invalidFields(540, null)).containsExactly("takenAtOffsetSource");
        assertThat(invalidFields(null, 1601)).containsExactly("takenAtOffsetMinutes");
    }

    @ParameterizedTest(name = "offset = {0}")
    @ValueSource(ints = {-735, 855, 550, -1, Integer.MIN_VALUE, Integer.MAX_VALUE})
    @DisplayName("Spec#161 - 範囲外と、15分の倍数でないオフセットは受け付けない")
    void testInvalidOffset(int offsetMinutes) {
        assertThat(invalidFields(offsetMinutes, 1601)).containsExactly("takenAtOffsetMinutes");
    }

    @ParameterizedTest(name = "source = {0}")
    @ValueSource(ints = {1600, 1603, 0})
    @DisplayName("Spec#161 - 知らない出どころは受け付けない")
    void testUnknownSource(int offsetSource) {
        assertThat(invalidFields(540, offsetSource)).containsExactly("takenAtOffsetSource");
    }
}
