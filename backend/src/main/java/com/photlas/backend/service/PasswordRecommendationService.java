package com.photlas.backend.service;

import com.photlas.backend.dto.PasswordRecommendationResponse;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.User;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.exception.UnauthorizedException;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * Spec#81 Phase 4f - パスワード推奨バナー制御サービス（Round 12 / Q8 / [2-G]）。
 *
 * <p>判定条件（全て満たすと {@code shouldRecommend=true}）:
 * <ul>
 *   <li>{@code usernameTemporary == false}</li>
 *   <li>{@code password_hash IS NULL}</li>
 *   <li>{@code dismissed_at IS NULL} または {@code dismissed_at + 7 days < NOW()}</li>
 *   <li>{@code user_oauth_connections} にレコードが存在する（空ならフェイルセーフで false）</li>
 * </ul>
 *
 * <p>dismiss は {@code users.password_recommendation_dismissed_at} を NOW() に更新する。
 */
@Service
public class PasswordRecommendationService {

    private static final Logger logger = LoggerFactory.getLogger(PasswordRecommendationService.class);

    static final int DISMISS_TTL_DAYS = 7;

    private final UserRepository userRepository;
    private final UserOAuthConnectionRepository userOAuthConnectionRepository;

    public PasswordRecommendationService(
            UserRepository userRepository,
            UserOAuthConnectionRepository userOAuthConnectionRepository) {
        this.userRepository = userRepository;
        this.userOAuthConnectionRepository = userOAuthConnectionRepository;
    }

    /**
     * 指定 email のユーザーに対しバナー表示要否と推奨プロバイダ名を返す。
     */
    @Transactional(readOnly = true)
    public PasswordRecommendationResponse evaluate(String email) {
        User user = findUserOrThrow(email);

        // password_hash != null: パスワード既設定、推奨不要
        if (user.getPasswordHash() != null) {
            return new PasswordRecommendationResponse(false, null);
        }

        // 表示名が仮のうちは表示しない（表示名確定導線を優先）
        if (user.isUsernameTemporary()) {
            return new PasswordRecommendationResponse(false, null);
        }

        // dismissed_at が 7 日以内なら抑止
        LocalDateTime dismissedAt = user.getPasswordRecommendationDismissedAt();
        if (dismissedAt != null && dismissedAt.plusDays(DISMISS_TTL_DAYS).isAfter(LocalDateTime.now())) {
            return new PasswordRecommendationResponse(false, null);
        }

        // OAuth 連携が無ければデータ不整合（§3.28 で保証されているはず）、フェイルセーフ
        List<UserOAuthConnection> connections = userOAuthConnectionRepository.findByUserId(user.getId());
        if (connections.isEmpty()) {
            logger.warn("OAuth のみユーザー (id={}) に user_oauth_connections レコードが存在しません。データ不整合の可能性。",
                    user.getId());
            return new PasswordRecommendationResponse(false, null);
        }

        String providerName = resolveProviderName(connections);
        return new PasswordRecommendationResponse(true, providerName);
    }

    /**
     * バナー表示を 7 日間抑止する（dismissed_at を NOW() に更新）。
     */
    @Transactional
    public void dismiss(String email) {
        User user = findUserOrThrow(email);
        user.setPasswordRecommendationDismissedAt(LocalDateTime.now());
        userRepository.save(user);
    }

    /**
     * バナーの文言を決めるプロバイダ名を返す。複数とつながっていれば最初に見つかったもの。
     * Spec#163: Apple は iOS アプリでしか使えず、文言も変わるので、ほかの SNS があればそちらを優先する。
     */
    private static String resolveProviderName(List<UserOAuthConnection> connections) {
        return connections.stream()
                .map(UserOAuthConnection::getProviderCode)
                .filter(Objects::nonNull)
                .map(OAuthProvider::fromCode)
                .min(Comparator.comparing(provider -> provider == OAuthProvider.APPLE))
                .map(OAuthProvider::name)
                .orElse(null);
    }

    private User findUserOrThrow(String email) {
        return userRepository.findByEmail(email)
                .orElseThrow(() -> new UnauthorizedException("ユーザーが見つかりません"));
    }
}
