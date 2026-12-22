package com.photlas.backend.entity;

import java.util.Arrays;
import java.util.Objects;
import java.util.Optional;

/**
 * Spec#81 - OAuth プロバイダー列挙型。
 *
 * 数値コード: 1401=GOOGLE, 1402=LINE, 1403=APPLE（CodeConstants 他フィールドとの衝突回避のため 1400 番台）。
 * Spring Security OAuth2 Client の registrationId ("google" / "line") と対応する。
 */
public enum OAuthProvider {

    GOOGLE(1401, "google"),
    LINE(1402, "line"),
    /** Spec#163: iOS アプリだけで使う。Spring Security の OAuth2 ログインは通らない */
    APPLE(1403, "apple");

    private final int code;
    private final String registrationId;

    OAuthProvider(int code, String registrationId) {
        this.code = code;
        this.registrationId = registrationId;
    }

    public int getCode() {
        return code;
    }

    public String getRegistrationId() {
        return registrationId;
    }

    /**
     * 数値コードから enum 値を逆引きする。
     *
     * @param code 1401・1402・1403 のいずれか
     * @return 対応する OAuthProvider
     * @throws IllegalArgumentException 未定義コードのとき
     */
    public static OAuthProvider fromCode(int code) {
        return findByCode(code)
                .orElseThrow(() -> new IllegalArgumentException("不明な OAuthProvider コード: " + code));
    }

    /**
     * Spec#163: 数値コードから enum 値を探す。知らないコードを例外にせず、読み飛ばしたいときに使う。
     *
     * @param code 数値コード
     * @return 対応する OAuthProvider。知らないコードと null は空
     */
    public static Optional<OAuthProvider> findByCode(Integer code) {
        return Arrays.stream(values())
                .filter(provider -> Objects.equals(provider.code, code))
                .findFirst();
    }

    /**
     * Spring Security の registrationId から enum 値を逆引きする。
     *
     * @param registrationId "google"・"line"・"apple" のいずれか
     * @return 対応する OAuthProvider
     * @throws IllegalArgumentException 未定義 registrationId のとき
     */
    public static OAuthProvider fromRegistrationId(String registrationId) {
        for (OAuthProvider provider : values()) {
            if (provider.registrationId.equals(registrationId)) {
                return provider;
            }
        }
        throw new IllegalArgumentException("不明な OAuthProvider registrationId: " + registrationId);
    }
}
