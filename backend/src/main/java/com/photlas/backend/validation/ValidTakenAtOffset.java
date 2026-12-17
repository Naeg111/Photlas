package com.photlas.backend.validation;

import jakarta.validation.Constraint;
import jakarta.validation.Payload;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Spec#161: 撮影日時の UTC オフセットと出どころを、組として検証するクラスレベルのバリデーション。
 */
@Documented
@Constraint(validatedBy = TakenAtOffsetValidator.class)
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidTakenAtOffset {
    String message() default "撮影日時の UTC オフセットが不正です";
    Class<?>[] groups() default {};
    Class<? extends Payload>[] payload() default {};
}
