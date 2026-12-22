package com.photlas.backend.security;

import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.service.OAuthLinkConfirmationService;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.web.authentication.SimpleUrlAuthenticationFailureHandler;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * Spec#81 Phase 3e / Spec#99 - OAuth ログイン失敗時のハンドラ。
 *
 * <p>通常の {@link OAuth2AuthenticationException} はエラーコードを
 * フラグメント {@code #error=<code>} に詰めて
 * {@code <frontendUrl>/oauth/callback} へリダイレクトする。
 * それ以外の {@link AuthenticationException} は汎用コード
 * {@code OAUTH_UNKNOWN_ERROR} にフォールバックする。
 *
 * <p>Spec#99 - 例外が {@link OAuth2LinkConfirmationException} の場合は
 * エラー扱いではなくリンク確認フロー扱いとし、
 * {@code #link_confirmation_token=<token>&provider=<PROVIDER>} 形式で
 * リダイレクトする。フロントエンドはこれを検出して
 * {@code LinkAccountConfirmDialog} を開く。
 *
 * <p>Spec#163: アプリから始めたログインでは、エラーも確認待ちも {@link AppLoginCallback} の URL で返す。
 *
 * <p>失敗時もセッションの {@link CustomOAuth2UserService#SESSION_ATTRIBUTE_LANG}
 * をクリアして、次回認可フローまで残さない。
 */
public class OAuth2LoginFailureHandler extends SimpleUrlAuthenticationFailureHandler {

    private static final String CALLBACK_PATH = "/oauth/callback";
    private static final String QUERY_KEY_ERROR = "error";
    private static final String QUERY_KEY_LINK_CONFIRMATION_TOKEN = "link_confirmation_token";
    private static final String QUERY_KEY_PROVIDER = "provider";
    static final String FALLBACK_ERROR_CODE = "OAUTH_UNKNOWN_ERROR";

    private final OAuthLinkConfirmationService linkConfirmationService;
    private final AppLoginCallback appLoginCallback;
    private final String frontendUrl;

    public OAuth2LoginFailureHandler(
            OAuthLinkConfirmationService linkConfirmationService,
            AppLoginCallback appLoginCallback,
            String frontendUrl) {
        this.linkConfirmationService = linkConfirmationService;
        this.appLoginCallback = appLoginCallback;
        this.frontendUrl = frontendUrl;
    }

    @Override
    public void onAuthenticationFailure(HttpServletRequest request, HttpServletResponse response,
                                        AuthenticationException exception)
            throws IOException, ServletException {
        Optional<String> appCodeChallenge = OAuth2LoginSession.findAppCodeChallenge(request);
        OAuth2LoginSession.clear(request);
        String target = appCodeChallenge.isPresent()
                ? buildAppUrl(exception, appCodeChallenge.get())
                : buildWebUrl(exception);
        getRedirectStrategy().sendRedirect(request, response, target);
    }

    private String buildAppUrl(AuthenticationException exception, String codeChallenge) {
        return exception instanceof OAuth2LinkConfirmationException linkEx
                ? appLoginCallback.urlForLinkConfirmation(linkEx.getLink(), codeChallenge)
                : appLoginCallback.urlForError(resolveErrorCode(exception));
    }

    private String buildWebUrl(AuthenticationException exception) {
        return exception instanceof OAuth2LinkConfirmationException linkEx
                ? buildLinkConfirmationUrl(linkEx.getLink())
                : buildErrorUrl(resolveErrorCode(exception));
    }

    private static String resolveErrorCode(AuthenticationException exception) {
        if (exception instanceof OAuth2AuthenticationException oauthEx) {
            OAuth2Error err = oauthEx.getError();
            if (err != null && err.getErrorCode() != null && !err.getErrorCode().isBlank()) {
                return err.getErrorCode();
            }
        }
        return FALLBACK_ERROR_CODE;
    }

    private String buildErrorUrl(String errorCode) {
        return frontendUrl + CALLBACK_PATH + '#' + QUERY_KEY_ERROR + '='
                + URLEncoder.encode(errorCode, StandardCharsets.UTF_8);
    }

    private String buildLinkConfirmationUrl(PendingOAuthLink link) {
        String token = URLEncoder.encode(linkConfirmationService.issue(link), StandardCharsets.UTF_8);
        String provider = URLEncoder.encode(link.provider().name(), StandardCharsets.UTF_8);
        return frontendUrl + CALLBACK_PATH + '#'
                + QUERY_KEY_LINK_CONFIRMATION_TOKEN + '=' + token
                + '&' + QUERY_KEY_PROVIDER + '=' + provider;
    }
}
