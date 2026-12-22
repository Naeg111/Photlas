package com.photlas.backend.security;

import com.photlas.backend.dto.PendingOAuthLink;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;

/**
 * Spec#99 - OAuth 認証時に既存メールアカウントとのリンク確認が必要な場合に投げる例外。
 *
 * <p>{@link OAuth2AuthenticationException} を継承するが、エラーではなく「確認待ち」を表す。
 * 受け取った側（Web は {@link OAuth2LoginFailureHandler}、アプリは使い捨てコードの交換、
 * Apple は API の応答）が、確認待ちの連携から確認用トークンを作って画面に渡す。
 *
 * <p>エラーコードは {@code OAUTH_LINK_CONFIRMATION_REQUIRED}（基底クラスの
 * {@link OAuth2Error} に格納）。失敗ハンドラがこの型を認識できなかった場合の
 * フォールバックとして、フロントエンドの i18n でも同名キーをハンドリングする。
 */
public class OAuth2LinkConfirmationException extends OAuth2AuthenticationException {

    /** 失敗ハンドラ・i18n で使用するエラーコード。 */
    public static final String ERROR_CODE = "OAUTH_LINK_CONFIRMATION_REQUIRED";

    private final transient PendingOAuthLink link;

    public OAuth2LinkConfirmationException(PendingOAuthLink link) {
        super(new OAuth2Error(ERROR_CODE,
                        "既存アカウントが検出されました。リンク確認が必要です", null),
                ERROR_CODE);
        this.link = link;
    }

    /** 確認を待っている連携。 */
    public PendingOAuthLink getLink() {
        return link;
    }
}
