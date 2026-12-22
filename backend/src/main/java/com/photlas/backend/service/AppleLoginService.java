package com.photlas.backend.service;

import com.photlas.backend.dto.AppleLoginRequest;
import com.photlas.backend.dto.AppleTokens;
import com.photlas.backend.dto.ClientType;
import com.photlas.backend.dto.OAuth2UserInfo;
import com.photlas.backend.dto.SocialLoginResponse;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AppleLoginFailedException;
import com.photlas.backend.security.OAuth2LinkConfirmationException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * Spec#163: Sign in with Apple のログインの流れをまとめるサービス。
 * Apple の応答を待つ間に DB の接続を占有しないよう、全体をトランザクションにはしない。
 */
@Service
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppleLoginService {

    private static final String CLAIM_EMAIL = "email";
    private static final String CLAIM_EMAIL_VERIFIED = "email_verified";
    private static final String ERROR_EMAIL_NOT_VERIFIED = "OAUTH_EMAIL_NOT_VERIFIED";

    private final AppleIdentityTokenVerifier tokenVerifier;
    private final AppleAuthClient appleAuthClient;
    private final OAuth2UserServiceHelper userServiceHelper;
    private final OAuthLinkConfirmationService linkConfirmationService;
    private final SocialLoginTokenService tokenService;

    public AppleLoginService(
            AppleIdentityTokenVerifier tokenVerifier,
            AppleAuthClient appleAuthClient,
            OAuth2UserServiceHelper userServiceHelper,
            OAuthLinkConfirmationService linkConfirmationService,
            SocialLoginTokenService tokenService) {
        this.tokenVerifier = tokenVerifier;
        this.appleAuthClient = appleAuthClient;
        this.userServiceHelper = userServiceHelper;
        this.linkConfirmationService = linkConfirmationService;
        this.tokenService = tokenService;
    }

    /**
     * Apple のログインの結果を確かめて、通行証か、連携の確認用トークンを返す。
     *
     * @param request        Apple から受け取ったトークンとコード
     * @param acceptLanguage Accept-Language ヘッダー（新規登録のときの言語設定に使う）
     * @return ログインの結果
     * @throws AppleLoginFailedException     本人確認ができない場合
     * @throws OAuth2AuthenticationException 停止中など、ログインを断る場合
     */
    public SocialLoginResponse login(AppleLoginRequest request, String acceptLanguage) {
        Jwt identityToken = tokenVerifier.verify(request.identityToken(), request.nonce());
        rejectUnverifiedEmail(identityToken);
        AppleTokens tokens = exchangeCodeOf(identityToken, request.authorizationCode());
        String language = AuthService.resolveRegistrationLanguage(request.language(), acceptLanguage);

        try {
            User user = userServiceHelper.processOAuthUser(new OAuth2UserInfo(
                    OAuthProvider.APPLE, identityToken.getSubject(), identityToken.getClaimAsString(CLAIM_EMAIL),
                    null, null, language, tokens.refreshToken(), clientTypeOf(request)));
            return tokenService.issue(user, request.clientType());
        } catch (OAuth2LinkConfirmationException e) {
            return SocialLoginResponse.linkRequired(
                    linkConfirmationService.issue(e.getLink()), e.getLink().provider());
        }
    }

    /** 確認されていないメールアドレスで、他人のアカウントとの連携に進ませない。 */
    private static void rejectUnverifiedEmail(Jwt identityToken) {
        // Apple は true を、真偽値ではなく文字列で返すことがある
        boolean verified = Boolean.parseBoolean(String.valueOf(identityToken.<Object>getClaim(CLAIM_EMAIL_VERIFIED)));
        if (identityToken.hasClaim(CLAIM_EMAIL) && !verified) {
            throw new OAuth2AuthenticationException(
                    new OAuth2Error(ERROR_EMAIL_NOT_VERIFIED, "Apple で確認されていないメールアドレスです", null),
                    ERROR_EMAIL_NOT_VERIFIED);
        }
    }

    /** コードを取り替え、identity token と同じ人のものであることを確かめる。 */
    private AppleTokens exchangeCodeOf(Jwt identityToken, String authorizationCode) {
        AppleTokens tokens = appleAuthClient.exchange(authorizationCode);
        if (!identityToken.getSubject().equals(tokenVerifier.decode(tokens.idToken()).getSubject())) {
            throw new AppleLoginFailedException("Apple のコードと identity token の持ち主が違います");
        }
        return tokens;
    }

    private static ClientType clientTypeOf(AppleLoginRequest request) {
        return request.clientType() == null ? ClientType.WEB : request.clientType();
    }
}
