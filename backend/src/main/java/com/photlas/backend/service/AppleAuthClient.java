package com.photlas.backend.service;

import com.photlas.backend.config.AppleLoginProperties;
import com.photlas.backend.dto.AppleTokens;
import com.photlas.backend.exception.AppleLoginFailedException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.time.Duration;

/** Spec#163: Apple の認証サーバーと通信するクラス。 */
@Component
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class AppleAuthClient {

    private static final Logger logger = LoggerFactory.getLogger(AppleAuthClient.class);

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(3);
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(5);

    private final RestClient restClient;
    private final AppleLoginProperties properties;
    private final AppleClientSecretFactory clientSecretFactory;

    public AppleAuthClient(AppleLoginProperties properties, AppleClientSecretFactory clientSecretFactory) {
        this.properties = properties;
        this.clientSecretFactory = clientSecretFactory;

        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(CONNECT_TIMEOUT);
        requestFactory.setReadTimeout(READ_TIMEOUT);
        this.restClient = RestClient.builder()
                .baseUrl(properties.baseUrl())
                .requestFactory(requestFactory)
                .build();
    }

    /**
     * authorization code を Apple のトークンに取り替える。
     *
     * @param authorizationCode アプリが Apple から受け取ったコード
     * @return Apple のトークン
     * @throws AppleLoginFailedException 取り替えられなかった場合
     */
    public AppleTokens exchange(String authorizationCode) {
        MultiValueMap<String, String> form = formWithClientSecret();
        form.add("grant_type", "authorization_code");
        form.add("code", authorizationCode);

        AppleTokens tokens = requestTokens(form);
        if (tokens == null || tokens.idToken() == null) {
            throw new AppleLoginFailedException("Apple の応答に id_token がありません");
        }
        return tokens;
    }

    private AppleTokens requestTokens(MultiValueMap<String, String> form) {
        try {
            return restClient.post().uri("/auth/token")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED).body(form)
                    .retrieve().body(AppleTokens.class);
        } catch (RestClientException e) {
            // 例外の文言には応答の中身が入ることがあるので、種類とステータスだけを書く
            logger.warn("Apple のコードの交換に失敗: type={}, status={}", e.getClass().getSimpleName(),
                    e instanceof RestClientResponseException response ? response.getStatusCode().value() : null);
            throw new AppleLoginFailedException("Apple のコードを確認できませんでした", e);
        }
    }

    /**
     * リフレッシュトークンを失効させ、Apple との連携を切る。
     *
     * @param refreshToken Apple のリフレッシュトークン
     * @throws RestClientException 失効できなかった場合
     */
    public void revoke(String refreshToken) {
        MultiValueMap<String, String> form = formWithClientSecret();
        form.add("token", refreshToken);
        form.add("token_type_hint", "refresh_token");
        restClient.post().uri("/auth/revoke")
                .contentType(MediaType.APPLICATION_FORM_URLENCODED).body(form)
                .retrieve().toBodilessEntity();
    }

    private MultiValueMap<String, String> formWithClientSecret() {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("client_id", properties.clientId());
        form.add("client_secret", clientSecretFactory.create());
        return form;
    }
}
