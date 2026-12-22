package com.photlas.backend.controller;

import com.photlas.backend.dto.AppSessionTokens;
import com.photlas.backend.dto.ClientType;
import com.photlas.backend.dto.ConfirmLinkRequest;
import com.photlas.backend.dto.ErrorResponse;
import com.photlas.backend.dto.LinkedAppSession;
import com.photlas.backend.dto.LoginRequest;
import com.photlas.backend.dto.PasswordResetRequest;
import com.photlas.backend.dto.RefreshTokenRequest;
import com.photlas.backend.dto.RegisterRequest;
import com.photlas.backend.dto.RegisterResponse;
import com.photlas.backend.dto.ResetPasswordRequest;
import com.photlas.backend.dto.SetInitialPasswordRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.service.AccountService;
import com.photlas.backend.service.AppSessionService;
import com.photlas.backend.service.AuthService;
import com.photlas.backend.service.JwtService;
import com.photlas.backend.service.OAuthLinkConfirmationService;
import com.photlas.backend.service.PasswordService;
import com.photlas.backend.service.PasswordSetupCodeService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;

/**
 * 認証関連のエンドポイントを提供するコントローラー
 * 例外処理はGlobalExceptionHandlerに委譲する。
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private static final String KEY_MESSAGE = "message";
    private static final String FIELD_EMAIL = "email";
    private static final String FIELD_TOKEN = "token";
    private static final String FIELD_REFRESH_TOKEN = "refreshToken";

    private final AuthService authService;
    private final PasswordService passwordService;
    private final AccountService accountService;
    private final OAuthLinkConfirmationService oauthLinkConfirmationService;
    private final JwtService jwtService;
    private final AppSessionService appSessionService;
    private final PasswordSetupCodeService passwordSetupCodeService;

    public AuthController(
            AuthService authService,
            PasswordService passwordService,
            AccountService accountService,
            OAuthLinkConfirmationService oauthLinkConfirmationService,
            JwtService jwtService,
            AppSessionService appSessionService,
            PasswordSetupCodeService passwordSetupCodeService) {
        this.authService = authService;
        this.passwordService = passwordService;
        this.accountService = accountService;
        this.oauthLinkConfirmationService = oauthLinkConfirmationService;
        this.jwtService = jwtService;
        this.appSessionService = appSessionService;
        this.passwordSetupCodeService = passwordSetupCodeService;
    }

    /**
     * ユーザー登録エンドポイント
     */
    @PostMapping("/register")
    public ResponseEntity<RegisterResponse> register(
            @Valid @RequestBody RegisterRequest request,
            @RequestHeader(value = "Accept-Language", required = false) String acceptLanguage) {
        RegisterResponse response = authService.registerUser(request, acceptLanguage);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    /**
     * ログインエンドポイント
     */
    @PostMapping("/login")
    public ResponseEntity<RegisterResponse> login(
            @Valid @RequestBody LoginRequest request,
            @RequestHeader(value = "Accept-Language", required = false) String acceptLanguage) {
        RegisterResponse response = authService.loginUser(request, acceptLanguage);
        return ResponseEntity.ok(response);
    }

    /**
     * Spec#163: アプリの通行証の取り直し。通行証が切れていても、更新用トークンだけで呼べる。
     */
    @PostMapping("/refresh")
    public AppSessionTokens refresh(@Valid @RequestBody RefreshTokenRequest request) {
        return appSessionService.refresh(request.refreshToken());
    }

    /**
     * Spec#163: アプリのログアウト。その端末の更新用トークンを無効にする。
     */
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@Valid @RequestBody RefreshTokenRequest request) {
        appSessionService.end(request.refreshToken());
        return ResponseEntity.noContent().build();
    }

    /**
     * メールアドレス認証エンドポイント
     */
    @GetMapping("/verify-email")
    public ResponseEntity<Map<String, String>> verifyEmail(@RequestParam String token) {
        authService.verifyEmail(token);

        Map<String, String> response = new HashMap<>();
        response.put(KEY_MESSAGE, "メールアドレスの認証が完了しました。ログインしてください。");
        return ResponseEntity.ok(response);
    }

    /**
     * 認証メール再送エンドポイント
     */
    @PostMapping("/resend-verification")
    public ResponseEntity<?> resendVerification(@RequestBody Map<String, String> request) {
        String email = request.get(FIELD_EMAIL);
        if (email == null || email.isBlank()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(new ErrorResponse(ErrorCodes.EMAIL_REQUIRED, "メールアドレスは必須です"));
        }
        authService.resendVerificationEmail(email);

        Map<String, String> response = new HashMap<>();
        response.put(KEY_MESSAGE, "認証メールを再送信しました。メールをご確認ください。");
        return ResponseEntity.ok(response);
    }

    /**
     * パスワードリセットリクエスト
     */
    @PostMapping("/password-reset-request")
    public ResponseEntity<Map<String, String>> passwordResetRequest(@Valid @RequestBody PasswordResetRequest request) {
        passwordService.requestPasswordReset(request.getEmail());

        Map<String, String> response = new HashMap<>();
        response.put(KEY_MESSAGE, "パスワードリセット用のメールを送信しました。メールをご確認ください。");
        return ResponseEntity.ok(response);
    }

    /**
     * パスワード再設定
     */
    @PostMapping("/reset-password")
    public ResponseEntity<Map<String, String>> resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        passwordService.resetPassword(request.getToken(), request.getNewPassword());

        Map<String, String> response = new HashMap<>();
        response.put(KEY_MESSAGE, "パスワードが正常に再設定されました");
        return ResponseEntity.ok(response);
    }

    /**
     * Spec#86: メールアドレス変更確認
     * トークンを検証し、メールアドレスを更新する。ログインし直してもらうため、通行証は返さない（Spec#163）。
     */
    @GetMapping("/confirm-email-change")
    public ResponseEntity<Map<String, String>> confirmEmailChange(@RequestParam String token) {
        String newEmail = accountService.confirmEmailChange(token);
        return ResponseEntity.ok(Map.of(FIELD_EMAIL, newEmail));
    }

    /**
     * Spec#81 Phase 4g: OAuth アカウントリンク確認エンドポイント（Q1）。
     *
     * <p>既存パスワードアカウントに OAuth 連携を結ぶ際、ユーザーが LinkAccountConfirmDialog で
     * 「連携する」を選択すると本エンドポイントが呼ばれる。短命トークンを消費して
     * UserOAuthConnection を作成し、JWT を返す（リンク成功直後からログイン状態）。
     * Spec#163: アプリからのときは、1時間の通行証と更新用トークンを返す。
     */
    @PostMapping("/oauth2/confirm-link")
    public ResponseEntity<Map<String, String>> confirmOAuthLink(@Valid @RequestBody ConfirmLinkRequest request) {
        if (request.getClientType() == ClientType.APP) {
            LinkedAppSession session = oauthLinkConfirmationService.consumeForApp(request.getToken());
            return ResponseEntity.ok(Map.of(
                    FIELD_EMAIL, session.email(),
                    FIELD_TOKEN, session.tokens().token(),
                    FIELD_REFRESH_TOKEN, session.tokens().refreshToken()));
        }

        User user = oauthLinkConfirmationService.consume(request.getToken());
        String jwt = jwtService.generateTokenWithRole(
                user.getEmail(), CodeConstants.roleToJwtString(user.getRole()));
        return ResponseEntity.ok(Map.of(FIELD_EMAIL, user.getEmail(), FIELD_TOKEN, jwt));
    }

    /**
     * Spec#163: 初回パスワード設定の前に、本人か確かめるための確認コードをメールで送る。
     */
    @PostMapping("/oauth2/password-code")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Map<String, String>> sendPasswordSetupCode(Authentication authentication) {
        passwordSetupCodeService.sendCode(authentication.getName());
        return ResponseEntity.ok(Map.of(KEY_MESSAGE, "確認コードを送りました"));
    }

    /**
     * Spec#81 Phase 4h: OAuth のみユーザー向け初回パスワード設定エンドポイント。
     *
     * <p>認証済み OAuth のみユーザー (password_hash == null) が任意でパスワードを設定する。
     * Spec#163: 本人は通行証と、メールに届いた確認コードで確かめる（SNS ログインのセッションでは通さない）。
     * 内部的には {@link PasswordService#setInitialPassword} を呼び、成功時は
     * password_recommendation_dismissed_at が NULL リセットされる。
     */
    @PostMapping("/oauth2/set-password")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Map<String, String>> setInitialPassword(
            @Valid @RequestBody SetInitialPasswordRequest request,
            Authentication authentication) {
        String email = authentication.getName();
        passwordService.setInitialPassword(email, request);

        Map<String, String> response = new HashMap<>();
        response.put(KEY_MESSAGE, "パスワードを設定しました");
        return ResponseEntity.ok(response);
    }
}
