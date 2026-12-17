package com.photlas.backend.validation;

import com.photlas.backend.dto.CreatePhotoRequest;
import com.photlas.backend.entity.CodeConstants;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;

import java.util.Set;

/**
 * Spec#161: {@link ValidTakenAtOffset} のバリデーター実装。
 *
 * <p>オフセットと出どころは両方そろって初めて意味を持つため、片方だけの投稿は受け付けない。</p>
 */
public class TakenAtOffsetValidator implements ConstraintValidator<ValidTakenAtOffset, CreatePhotoRequest> {

    private static final String FIELD_OFFSET = "takenAtOffsetMinutes";
    private static final String FIELD_SOURCE = "takenAtOffsetSource";

    /** 世界で使われているオフセットの範囲（-12:00〜+14:00）。 */
    private static final int MIN_OFFSET_MINUTES = -720;
    private static final int MAX_OFFSET_MINUTES = 840;

    /** 世界のオフセットは、ネパールの +05:45 なども含めて、すべて15分の倍数。 */
    private static final int OFFSET_STEP_MINUTES = 15;

    private static final Set<Integer> KNOWN_SOURCES = Set.of(
            CodeConstants.SHOT_AT_OFFSET_SOURCE_EXIF,
            CodeConstants.SHOT_AT_OFFSET_SOURCE_APP_MATCHING);

    @Override
    public boolean isValid(CreatePhotoRequest request, ConstraintValidatorContext context) {
        Integer offset = request.getTakenAtOffsetMinutes();
        Integer source = request.getTakenAtOffsetSource();
        if (offset == null && source == null) {
            return true;
        }
        if (offset == null || !isValidOffset(offset)) {
            return reject(context, FIELD_OFFSET);
        }
        if (source == null || !KNOWN_SOURCES.contains(source)) {
            return reject(context, FIELD_SOURCE);
        }
        return true;
    }

    private static boolean isValidOffset(int offset) {
        return offset >= MIN_OFFSET_MINUTES
                && offset <= MAX_OFFSET_MINUTES
                && offset % OFFSET_STEP_MINUTES == 0;
    }

    /** クラスレベルのエラーのままだと応答の errors に項目が出ないため、どの項目が悪いかを付け直す。 */
    private static boolean reject(ConstraintValidatorContext context, String field) {
        context.disableDefaultConstraintViolation();
        context.buildConstraintViolationWithTemplate(context.getDefaultConstraintMessageTemplate())
                .addPropertyNode(field)
                .addConstraintViolation();
        return false;
    }
}
