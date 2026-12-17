package com.photlas.backend.validation;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#161: 撮影日時のバリデーション（@ValidTakenAt）のテスト
 */
public class TakenAtValidatorTest {

    /** 日本時間では 2026-12-18 00:30。UTC で比べないと、上限が9時間ずれる時刻にしてある。 */
    private static final Instant NOW = Instant.parse("2026-12-17T15:30:00Z");

    private Validator validator;

    private record Target(@ValidTakenAt String takenAt) {}

    @BeforeEach
    void setUp() {
        validator = Validation.byDefaultProvider()
                .configure()
                .clockProvider(() -> Clock.fixed(NOW, ZoneId.of("Asia/Tokyo")))
                .buildValidatorFactory()
                .getValidator();
    }

    private boolean isValid(String takenAt) {
        return validator.validate(new Target(takenAt)).isEmpty();
    }

    @ParameterizedTest(name = "\"{0}\"")
    @ValueSource(strings = {
            "2026-11-11T14:30:00",
            "2024-02-29T23:59:59",
            "1990-01-01T00:00:00",
            "2026-12-19T15:30:00"
    })
    @DisplayName("Spec#161 - 形式と範囲が正しい撮影日時は受け付ける（下限と上限ちょうどを含む）")
    void testValidTakenAt(String takenAt) {
        assertThat(isValid(takenAt)).isTrue();
    }

    @ParameterizedTest(name = "\"{0}\"")
    @ValueSource(strings = {"1989-12-31T23:59:59", "2026-12-19T15:30:01", "2037-01-01T00:00:00", "1899-11-30T00:00:00"})
    @DisplayName("Spec#161 - 1990年より前と、今の UTC + 2日より後は受け付けない")
    void testOutOfRangeTakenAt(String takenAt) {
        assertThat(isValid(takenAt)).isFalse();
    }

    @ParameterizedTest(name = "\"{0}\"")
    @ValueSource(strings = {
            "2026-11-11T14:30:00Z",
            "2026-11-11T14:30:00+09:00",
            "2026-11-11T14:30:00.5",
            "2026-11-11T14:30",
            "2026-11-11 14:30:00",
            "2026:11:11 14:30:00",
            "2026-02-30T10:00:00",
            "2025-02-29T10:00:00",
            "2026-11-11T24:00:00",
            " 2026-11-11T14:30:00",
            "+2026-11-11T14:30:00",
            "abc"
    })
    @DisplayName("Spec#161 - 形式が違う値と、実在しない日時は受け付けない")
    void testMalformedTakenAt(String takenAt) {
        assertThat(isValid(takenAt)).isFalse();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    @DisplayName("Spec#161 - 未入力は @NotBlank に任せる（エラーを二重に出さない）")
    void testBlankIsLeftToNotBlank(String takenAt) {
        assertThat(isValid(takenAt)).isTrue();
    }
}
