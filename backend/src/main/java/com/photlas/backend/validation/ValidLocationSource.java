package com.photlas.backend.validation;

import jakarta.validation.Constraint;
import jakarta.validation.Payload;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Spec#165: 撮影場所の出どころと信頼度を、組として検証するクラスレベルのバリデーション。
 */
@Documented
@Constraint(validatedBy = LocationSourceValidator.class)
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
public @interface ValidLocationSource {
    String message() default "撮影場所の出どころが不正です";
    Class<?>[] groups() default {};
    Class<? extends Payload>[] payload() default {};
}
