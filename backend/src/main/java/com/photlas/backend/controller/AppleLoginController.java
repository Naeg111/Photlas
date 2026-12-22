package com.photlas.backend.controller;

import com.photlas.backend.dto.AppleLoginRequest;
import com.photlas.backend.dto.SocialLoginResponse;
import com.photlas.backend.service.AppleLoginService;
import jakarta.validation.Valid;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Spec#163: Sign in with Apple のコントローラー。
 * iOS がアプリの中で済ませた Apple のログインの結果を受け取るので、Google・LINE のようなリダイレクトはない。
 */
@RestController
@RequestMapping("/api/v1/auth/apple")
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppleLoginController {

    private final AppleLoginService appleLoginService;

    public AppleLoginController(AppleLoginService appleLoginService) {
        this.appleLoginService = appleLoginService;
    }

    /**
     * Apple のログインの結果を、通行証か、連携の確認用トークンに取り替える。
     */
    @PostMapping
    public SocialLoginResponse login(
            @Valid @RequestBody AppleLoginRequest request,
            @RequestHeader(value = HttpHeaders.ACCEPT_LANGUAGE, required = false) String acceptLanguage) {
        return appleLoginService.login(request, acceptLanguage);
    }
}
