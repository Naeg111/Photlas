package com.photlas.backend.validation;

import jakarta.validation.Constraint;
import jakarta.validation.Payload;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Spec#161: 撮影日時の形式（{@code 2026-11-11T14:30:00}）と範囲を検証するバリデーション。
 * 未入力は {@code @NotBlank} に任せる。
 */
@Documented
@Constraint(validatedBy = TakenAtValidator.class)
@Target(ElementType.FIELD)
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidTakenAt {
    String message() default "撮影日時の形式または範囲が不正です";
    Class<?>[] groups() default {};
    Class<? extends Payload>[] payload() default {};
}
