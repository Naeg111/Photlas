package com.photlas.backend.controller;

import com.photlas.backend.dto.ExchangeCodeRequest;
import com.photlas.backend.dto.SocialLoginResponse;
import com.photlas.backend.service.AuthExchangeService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Spec#163: SNS ログインの使い捨てコードを通行証に取り替えるコントローラー。
 * セッションを使う {@code /api/v1/auth/oauth2/**} の外に置き、Web でも使えるようにしている。
 */
@RestController
@RequestMapping("/api/v1/auth/exchange")
public class AuthExchangeController {

    private final AuthExchangeService authExchangeService;

    public AuthExchangeController(AuthExchangeService authExchangeService) {
        this.authExchangeService = authExchangeService;
    }

    /**
     * コードを、通行証か、連携の確認用トークンに取り替える。
     */
    @PostMapping
    public SocialLoginResponse exchange(@Valid @RequestBody ExchangeCodeRequest request) {
        return authExchangeService.exchange(request);
    }
}
