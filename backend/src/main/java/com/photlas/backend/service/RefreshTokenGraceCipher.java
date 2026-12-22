package com.photlas.backend.service;

import com.photlas.backend.util.OAuthTokenEncryptor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Base64;

/**
 * Spec#163: 取り替えた直後の猶予（60秒）に返す、次の更新用トークンの控えを暗号化する。
 *
 * <p>鍵は、サーバーの秘密（環境変数）と、取り替えに使った古いトークンの両方から作る。
 * 古いトークンの生の値は DB にないため、DB とサーバーの秘密が両方漏れても、控えだけでは元に戻せない。
 * OAuth 用の暗号化の鍵を使わないのは、Google・LINE のログインが無効の環境では設定されていないため。</p>
 */
@Component
public class RefreshTokenGraceCipher {

    private static final String HMAC_ALGORITHM = "HmacSHA256";
    /** 同じ秘密から作るほかの値（JWT の署名）と混ざらないようにする印 */
    private static final String KEY_PURPOSE = "photlas:refresh-token-grace:v1:";

    private final byte[] serverSecret;

    public RefreshTokenGraceCipher(@Value("${jwt.secret}") String serverSecret) {
        this.serverSecret = serverSecret.getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 次のトークンを暗号化する。
     *
     * @param nextToken 次の更新用トークン
     * @param oldToken  取り替えに使った古いトークン
     * @return 暗号文と IV
     */
    public OAuthTokenEncryptor.Encrypted encrypt(String nextToken, String oldToken) {
        return encryptorFor(oldToken).encrypt(nextToken);
    }

    /**
     * 控えから次のトークンを取り出す。
     *
     * @param encrypted 暗号文と IV
     * @param oldToken  取り替えに使った古いトークン
     * @return 次の更新用トークン
     */
    public String decrypt(OAuthTokenEncryptor.Encrypted encrypted, String oldToken) {
        return encryptorFor(oldToken).decrypt(encrypted.ciphertext(), encrypted.iv());
    }

    private OAuthTokenEncryptor encryptorFor(String oldToken) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(serverSecret, HMAC_ALGORITHM));
            byte[] key = mac.doFinal((KEY_PURPOSE + oldToken).getBytes(StandardCharsets.UTF_8));
            return new OAuthTokenEncryptor(Base64.getEncoder().encodeToString(key));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("更新用トークンの控えの鍵を作れませんでした", e);
        }
    }
}
