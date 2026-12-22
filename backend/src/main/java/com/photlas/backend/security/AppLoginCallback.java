package com.photlas.backend.security;

import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.service.AuthExchangeService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Spec#163: アプリからの SNS ログインの戻り先の URL を作るクラス。
 * URL は端末の履歴などに残るため、使い捨てコードかエラーコードだけを付け、通行証や確認用トークンは付けない。
 */
@Component
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppLoginCallback {

    private static final String HTTPS_CALLBACK_PATH = "/app/auth/callback";
    private static final String CUSTOM_SCHEME_CALLBACK_URL = "photlas://app/auth/callback";
    /** 独自スキームを決して使わない環境のプロファイル */
    private static final Profiles PUBLIC_PROFILES = Profiles.of("prod", "staging");

    private final AuthExchangeService authExchangeService;
    private final String callbackUrl;

    /**
     * @param customSchemeEnabled 独自スキームで戻すかどうか。ほかのアプリに横取りされうるので、ローカルでの開発だけで使う
     * @param environment         今のプロファイル。設定は環境変数でも変えられてしまうので、
     *                            本番・ステージングかどうかをここで確かめる
     */
    public AppLoginCallback(
            AuthExchangeService authExchangeService,
            @Value("${app.frontend-url}") String frontendUrl,
            @Value("${app-login.custom-scheme-enabled}") boolean customSchemeEnabled,
            Environment environment) {
        this.authExchangeService = authExchangeService;
        boolean usesCustomScheme = customSchemeEnabled && !environment.acceptsProfiles(PUBLIC_PROFILES);
        this.callbackUrl = usesCustomScheme ? CUSTOM_SCHEME_CALLBACK_URL : frontendUrl + HTTPS_CALLBACK_PATH;
    }

    /** ログインできたときの戻り先。 */
    String urlForLogin(Long userId, String codeChallenge) {
        return withParameter("code", authExchangeService.issueForLogin(userId, codeChallenge));
    }

    /** 既存アカウントとの連携の確認が必要なときの戻り先。 */
    String urlForLinkConfirmation(PendingOAuthLink link, String codeChallenge) {
        return withParameter("code", authExchangeService.issueForLink(link, codeChallenge));
    }

    /** ログインできなかったときの戻り先。 */
    String urlForError(String errorCode) {
        return withParameter("error", errorCode);
    }

    private String withParameter(String name, String value) {
        return callbackUrl + '?' + name + '=' + URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
