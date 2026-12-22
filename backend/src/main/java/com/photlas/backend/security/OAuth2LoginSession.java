package com.photlas.backend.security;

import com.photlas.backend.dto.ClientType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.security.oauth2.core.endpoint.OAuth2ParameterNames;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.io.Serializable;
import java.util.Objects;
import java.util.Optional;

/**
 * SNS ログインの開始から戻ってくるまでの間、セッションに持つ情報の読み書き。
 */
final class OAuth2LoginSession {

    private static final String ATTRIBUTE_APP_LOGIN = "photlas.oauth2.appLogin";

    /**
     * Spec#163: アプリから始めた1回のログイン。
     *
     * @param state         そのログインを見分ける値。OS のログイン画面はブラウザとセッションを共有するので、
     *                      同じブラウザの Web のログインと取り違えないように持つ
     * @param codeChallenge アプリが作った値（PKCE）
     */
    private record AppLogin(String state, String codeChallenge) implements Serializable {}

    private OAuth2LoginSession() {}

    /** アプリからのログインを始める。 */
    static void startFromApp(HttpServletRequest request, String state, String codeChallenge) {
        request.getSession(true).setAttribute(ATTRIBUTE_APP_LOGIN, new AppLogin(state, codeChallenge));
    }

    /** Web からのログインを始める。途中でやめたアプリのログインが残っていれば消す。 */
    static void startFromWeb(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.removeAttribute(ATTRIBUTE_APP_LOGIN);
        }
    }

    /** 戻ってきたログインがアプリから始めたものなら、その code_challenge を返す。 */
    static Optional<String> findAppCodeChallenge(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null || !(session.getAttribute(ATTRIBUTE_APP_LOGIN) instanceof AppLogin appLogin)) {
            return Optional.empty();
        }
        return Objects.equals(appLogin.state(), request.getParameter(OAuth2ParameterNames.STATE))
                ? Optional.of(appLogin.codeChallenge())
                : Optional.empty();
    }

    /** 終わったログインの情報を消し、次のログインに残さない。 */
    static void clear(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null) {
            return;
        }
        session.removeAttribute(CustomOAuth2UserService.SESSION_ATTRIBUTE_LANG);
        if (findAppCodeChallenge(request).isPresent()) {
            session.removeAttribute(ATTRIBUTE_APP_LOGIN);
        }
    }

    /** 処理中のログインを始めたときの表示言語。分からなければ null。 */
    static String currentLanguage() {
        return currentRequest()
                .map(request -> request.getSession(false))
                .map(session -> session.getAttribute(CustomOAuth2UserService.SESSION_ATTRIBUTE_LANG))
                .map(Object::toString)
                .orElse(null);
    }

    /** 処理中のログインを始めた側の種類。 */
    static ClientType currentClientType() {
        return currentRequest().flatMap(OAuth2LoginSession::findAppCodeChallenge).isPresent()
                ? ClientType.APP
                : ClientType.WEB;
    }

    private static Optional<HttpServletRequest> currentRequest() {
        return RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes
                ? Optional.of(attributes.getRequest())
                : Optional.empty();
    }
}
