package com.photlas.backend.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Spec#163: Sign in with Apple の設定。
 *
 * @param baseUrl    Apple の認証サーバーの URL
 * @param clientId   アプリの Bundle ID
 * @param teamId     Apple Developer のチーム ID
 * @param keyId      鍵（.p8）の ID
 * @param privateKey 鍵（.p8）の中身。改行は {@code \n} と書いてもよい
 */
@ConfigurationProperties("apple.login")
public record AppleLoginProperties(
        String baseUrl, String clientId, String teamId, String keyId, String privateKey) {

    /** ログに書かれても鍵が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "AppleLoginProperties[masked]";
    }
}
