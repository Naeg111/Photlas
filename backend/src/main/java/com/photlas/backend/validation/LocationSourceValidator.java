package com.photlas.backend.validation;

import com.photlas.backend.dto.CreatePhotoRequest;
import com.photlas.backend.entity.CodeConstants;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;

import java.util.Set;

/**
 * Spec#165: {@link ValidLocationSource} のバリデーター実装。
 *
 * <p>信頼度は、アプリの照合で決めた場所がどのくらい当たっていそうかを表す。照合で決めた写真では必ず要り、
 * ほかの写真では意味を持たないため受け付けない。</p>
 */
public class LocationSourceValidator implements ConstraintValidator<ValidLocationSource, CreatePhotoRequest> {

    private static final String FIELD_SOURCE = "locationSource";
    private static final String FIELD_CONFIDENCE = "locationConfidence";

    private static final Set<Integer> KNOWN_SOURCES = Set.of(
            CodeConstants.LOCATION_SOURCE_EXIF_GPS,
            CodeConstants.LOCATION_SOURCE_APP_MATCHING,
            CodeConstants.LOCATION_SOURCE_MANUAL);

    private static final Set<Integer> KNOWN_CONFIDENCES = Set.of(
            CodeConstants.LOCATION_CONFIDENCE_HIGH,
            CodeConstants.LOCATION_CONFIDENCE_MEDIUM,
            CodeConstants.LOCATION_CONFIDENCE_LOW);

    @Override
    public boolean isValid(CreatePhotoRequest request, ConstraintValidatorContext context) {
        Integer source = request.getLocationSource();
        // 更新前の画面は出どころを送らない。そのときはサーバーが決める
        if (source != null && !KNOWN_SOURCES.contains(source)) {
            return reject(context, FIELD_SOURCE);
        }
        if (!isValidConfidence(source, request.getLocationConfidence())) {
            return reject(context, FIELD_CONFIDENCE);
        }
        return true;
    }

    private static boolean isValidConfidence(Integer source, Integer confidence) {
        if (!Integer.valueOf(CodeConstants.LOCATION_SOURCE_APP_MATCHING).equals(source)) {
            return confidence == null;
        }
        return confidence != null && KNOWN_CONFIDENCES.contains(confidence);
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
