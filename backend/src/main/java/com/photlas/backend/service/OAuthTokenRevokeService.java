package com.photlas.backend.service;

import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.util.OAuthTokenEncryptor;
import com.photlas.backend.util.SecurityAuditLogger;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

/**
 * Spec#81 Phase 4c - 退会時の OAuth トークン revoke サービス（Round 12 / Q9）。
 * Google・LINE は access_token、Apple は期限のないリフレッシュトークンを使う（Spec#163）。
 *
 * <p>処理フロー（ユーザー 1 人あたり）:
 * <ol>
 *   <li>各連携について: トークンが null / token_expires_at が過去 / 復号失敗 / revoke 失敗 の
 *       いずれかに該当する場合は WARN ログを残してスキップ（best-effort）</li>
 *   <li>revoke 成功時のみ、保存しているトークンを消す</li>
 * </ol>
 *
 * <p>例外は全て飲み込み、退会処理トランザクション（既に commit 済み）を巻き戻さない。
 * 非同期実行（{@code @Async("taskExecutor")}）でレスポンスをブロックしない。
 */
@Service
@ConditionalOnProperty(name = "photlas.oauth.enabled", havingValue = "true")
public class OAuthTokenRevokeService {

    private final UserOAuthConnectionRepository userOAuthConnectionRepository;
    private final OAuthTokenEncryptor encryptor;
    private final SecurityAuditLogger auditLogger;
    private final OAuthProviderRevokeClient revokeClient;

    public OAuthTokenRevokeService(
            UserOAuthConnectionRepository userOAuthConnectionRepository,
            OAuthTokenEncryptor encryptor,
            SecurityAuditLogger auditLogger,
            OAuthProviderRevokeClient revokeClient) {
        this.userOAuthConnectionRepository = userOAuthConnectionRepository;
        this.encryptor = encryptor;
        this.auditLogger = auditLogger;
        this.revokeClient = revokeClient;
    }

    /**
     * 指定した OAuth 連携について、トークンの revoke を試みる。
     *
     * @param userId      対象ユーザー ID
     * @param connections 対象の連携。登録の取り消しでは、この処理が始まる前に行が消えるので、
     *                    呼び出し元が先に読んで渡す
     * @return 非同期完了を表す CompletableFuture（結果は無視可）
     */
    @Async("taskExecutor")
    public CompletableFuture<Void> revokeForUser(Long userId, List<UserOAuthConnection> connections) {
        for (UserOAuthConnection conn : connections) {
            try {
                revokeSingleConnection(userId, conn);
            } catch (Exception e) {
                // 想定外の例外もここで飲み込み、次の連携の revoke を続行する
                logFailure(userId, conn, "unexpected_error");
            }
        }
        return CompletableFuture.completedFuture(null);
    }

    private void revokeSingleConnection(Long userId, UserOAuthConnection conn) {
        // 暗号化トークンが無ければ revoke 対象なし
        OAuthTokenEncryptor.Encrypted encryptedToken = tokenToRevoke(conn);
        if (encryptedToken == null) {
            return;
        }

        // 期限切れトークンは revoke してもエラーになるだけなのでスキップ（best-effort）
        if (isExpired(conn)) {
            logFailure(userId, conn, "expired");
            return;
        }

        String token;
        try {
            token = encryptor.decrypt(encryptedToken.ciphertext(), encryptedToken.iv());
        } catch (Exception e) {
            logFailure(userId, conn, "decrypt_failed");
            return;
        }

        try {
            revokeClient.revoke(OAuthProvider.fromCode(conn.getProviderCode()), token);
        } catch (Exception e) {
            logFailure(userId, conn, e.getClass().getSimpleName());
            return;
        }

        // 成功: トークンを DB から消す（再取得は次回 OAuth ログイン時）
        userOAuthConnectionRepository.clearTokens(conn.getId());
    }

    /** リフレッシュトークンには期限がないので、アクセストークンを使うときだけ確かめる。 */
    private static boolean isExpired(UserOAuthConnection conn) {
        return conn.getRefreshToken() == null
                && conn.getTokenExpiresAt() != null
                && conn.getTokenExpiresAt().isBefore(LocalDateTime.now());
    }

    private void logFailure(Long userId, UserOAuthConnection conn, String reason) {
        auditLogger.logWarn(
                SecurityAuditLogger.Event.OAUTH_TOKEN_REVOKE_FAILED,
                fields(userId, conn.getProviderCode(), reason));
    }

    private static OAuthTokenEncryptor.Encrypted tokenToRevoke(UserOAuthConnection conn) {
        if (conn.getRefreshToken() != null) {
            return conn.getRefreshToken();
        }
        return conn.getAccessTokenEncrypted() == null || conn.getTokenEncryptedIv() == null
                ? null
                : new OAuthTokenEncryptor.Encrypted(conn.getAccessTokenEncrypted(), conn.getTokenEncryptedIv());
    }

    /** PII を含まないフィールド構築（user_id / provider / reason のみ）。 */
    private static Map<String, Object> fields(Long userId, Integer providerCode, String reason) {
        // LinkedHashMap で順序を担保し、CloudWatch Logs Insights での集計を容易にする
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put("user_id", userId);
        fields.put("provider", providerName(providerCode));
        fields.put("reason", reason);
        return fields;
    }

    private static String providerName(Integer code) {
        try {
            return code == null ? "UNKNOWN" : OAuthProvider.fromCode(code).name();
        } catch (Exception e) {
            return "UNKNOWN";
        }
    }
}
