package com.photlas.backend.validation;

import com.photlas.backend.util.TakenAtFormat;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;

import java.time.LocalDateTime;
import java.time.ZoneOffset;

/**
 * Spec#161: {@link ValidTakenAt} のバリデーター実装。
 */
public class TakenAtValidator implements ConstraintValidator<ValidTakenAt, String> {

    @Override
    public boolean isValid(String takenAt, ConstraintValidatorContext context) {
        if (takenAt == null || takenAt.isBlank()) {
            return true;
        }
        // サーバーのタイムゾーンによって上限が変わらないよう、UTC で比べる
        LocalDateTime utcNow = LocalDateTime.ofInstant(
                context.getClockProvider().getClock().instant(), ZoneOffset.UTC);
        return TakenAtFormat.parse(takenAt)
                .filter(parsed -> TakenAtFormat.isWithinRange(parsed, utcNow))
                .isPresent();
    }
}
