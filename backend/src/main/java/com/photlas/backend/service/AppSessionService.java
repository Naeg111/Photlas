package com.photlas.backend.service;

import com.photlas.backend.dto.AppSessionTokens;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.RefreshToken;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AccountSuspendedException;
import com.photlas.backend.exception.AdminAppLoginNotAllowedException;
import com.photlas.backend.exception.InvalidRefreshTokenException;
import com.photlas.backend.exception.UnauthorizedException;
import com.photlas.backend.repository.RefreshTokenRepository;
import com.photlas.backend.util.OAuthTokenEncryptor;
import com.photlas.backend.util.SecurityAuditLogger;
import com.photlas.backend.util.TokenGenerator;
import com.photlas.backend.util.TokenHasher;
import jakarta.persistence.EntityManager;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Spec#163: アプリのログインの維持（通行証と更新用トークンの発行・取り直し・無効化）。
 *
 * <p>発行・取り直し・無効化は、どれも先にユーザーの行をロックして1つずつ行う。
 * ロックしないと、「すべての端末を無効にする」のと同時に取り直しが行われたとき、
 * 新しく出たトークンだけが無効にならずに残ってしまう。</p>
 */
@Service
public class AppSessionService {

    /** 更新用トークンの有効期間。取り替えるたびに延びるので、「最後に使ってから90日」になる */
    private static final Duration REFRESH_TOKEN_TTL = Duration.ofDays(90);
    /** 取り替えの応答が届かなかったときのために、古いトークンでも同じ新しいトークンを返す時間 */
    private static final Duration ROTATION_GRACE = Duration.ofSeconds(60);

    private final RefreshTokenRepository refreshTokenRepository;
    private final RefreshTokenGraceCipher graceCipher;
    private final RefreshRateLimiter refreshRateLimiter;
    private final RowLockService rowLockService;
    private final JwtService jwtService;
    private final SecurityAuditLogger securityAuditLogger;
    private final EntityManager entityManager;
    private final Clock clock;

    public AppSessionService(
            RefreshTokenRepository refreshTokenRepository,
            RefreshTokenGraceCipher graceCipher,
            RefreshRateLimiter refreshRateLimiter,
            RowLockService rowLockService,
            JwtService jwtService,
            SecurityAuditLogger securityAuditLogger,
            EntityManager entityManager,
            Clock clock) {
        this.refreshTokenRepository = refreshTokenRepository;
        this.graceCipher = graceCipher;
        this.refreshRateLimiter = refreshRateLimiter;
        this.rowLockService = rowLockService;
        this.jwtService = jwtService;
        this.securityAuditLogger = securityAuditLogger;
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /**
     * 本人確認の済んだユーザーに、新しい端末としてトークンを発行する。
     *
     * @param user 本人確認の済んだユーザー
     * @return 通行証と更新用トークン
     * @throws AccountSuspendedException        停止中の場合
     * @throws AdminAppLoginNotAllowedException 管理者の場合
     */
    @Transactional
    public AppSessionTokens start(User user) {
        String verifiedPasswordHash = user.getPasswordHash();
        User lockedUser = rowLockService.lockUser(user.getId());
        // 本人確認のあと、ロックを待つ間にパスワードが変わっていたら、古いパスワードでのログインになる。
        // SNS だけで登録した人はパスワードがなく、両方 null で一致するので、そのまま通る
        if (!Objects.equals(verifiedPasswordHash, lockedUser.getPasswordHash())) {
            throw new UnauthorizedException("ログイン中にパスワードが変更されました");
        }
        rejectAdmin(lockedUser);
        if (hasRole(lockedUser, CodeConstants.ROLE_SUSPENDED)) {
            throw new AccountSuspendedException("アカウントが停止されています");
        }
        return new AppSessionTokens(createAccessToken(lockedUser),
                issueRefreshToken(lockedUser.getId(), UUID.randomUUID()));
    }

    /**
     * 管理者なら断る。90日使える管理者のトークンをスマホに残さないため、管理者は Web だけで使う。
     * {@link #start} でも確かめるが、メールでのログインは、断る前に退会済みのアカウントを復旧させないよう、先にこれを呼ぶ。
     *
     * @param user ログインしようとしているユーザー
     * @throws AdminAppLoginNotAllowedException 管理者の場合
     */
    public void rejectAdmin(User user) {
        if (hasRole(user, CodeConstants.ROLE_ADMIN)) {
            securityAuditLogger.logWarn(SecurityAuditLogger.Event.ADMIN_APP_LOGIN_REJECTED,
                    Map.of("user_id", user.getId()));
            throw new AdminAppLoginNotAllowedException("管理者はアプリからログインできません");
        }
    }

    /**
     * 更新用トークンを新しいものに取り替え、新しい通行証を返す。
     *
     * <p>使い回しを見つけたときの無効化は、例外を投げても取り消さない（{@code noRollbackFor}）。</p>
     *
     * <p>取り替えから60秒以内は、古いトークンを持つ人ならだれにでも同じ新しいトークンを渡す。盗まれた場合も同じだが、
     * 応答が届かなかった端末をログアウトさせないために受け入れている。</p>
     *
     * @param rawToken 更新用トークン
     * @return 新しい通行証と更新用トークン
     * @throws InvalidRefreshTokenException 無効・期限切れ・使い回しの場合
     */
    @Transactional(noRollbackFor = InvalidRefreshTokenException.class)
    public AppSessionTokens refresh(String rawToken) {
        RefreshToken token = refreshTokenRepository.findByTokenHash(TokenHasher.sha256Hex(rawToken))
                .orElseThrow(AppSessionService::invalidToken);
        // 大量の要求でロックを取り合わないよう、ロックの前に数える。無効なトークンも数えるため、トークンを盗んだ人は
        // 本物の端末の回数を使い切れるが、その人はトークンを使ってログアウトもさせられるので、新しい危険にはならない
        refreshRateLimiter.consume(token.getFamilyId());

        User user = rowLockService.findAndLockUser(token.getUserId()).orElseThrow(AppSessionService::invalidToken);
        // ロックを待つ間に、ほかの処理が使用済みや無効にしていることがあるため、読み直す
        entityManager.refresh(token);
        LocalDateTime now = LocalDateTime.now(clock);
        if (!token.isAlive(now) || !canUseApp(user)) {
            throw invalidToken();
        }
        String nextToken = token.getUsedAt() == null
                ? rotate(token, rawToken, now)
                : findGraceCopy(token, rawToken, now);
        return new AppSessionTokens(createAccessToken(user), nextToken);
    }

    /**
     * ログアウト。その端末のトークンをすべて無効にする。
     * 知らないトークンでも、何も知らせずに終える（トークンがあるかどうかを探らせない）。
     *
     * @param rawToken 更新用トークン
     */
    @Transactional
    public void end(String rawToken) {
        refreshTokenRepository.findByTokenHash(TokenHasher.sha256Hex(rawToken)).ifPresent(token -> {
            // 同時の取り直しを待たせるためのロック。ユーザーが削除済みならトークンも消えているので、結果は見ない
            rowLockService.findAndLockUser(token.getUserId());
            refreshTokenRepository.revokeByFamilyId(token.getFamilyId(), LocalDateTime.now(clock));
        });
    }

    /**
     * ユーザーのすべての端末のログインを無効にする。
     *
     * @param userId ユーザー ID
     */
    @Transactional
    public void revokeAll(Long userId) {
        rowLockService.findAndLockUser(userId);
        refreshTokenRepository.revokeByUserId(userId, LocalDateTime.now(clock));
    }

    /** 猶予の過ぎた控えを DB から消す。元に戻せる値を、必要な間だけ残すため。 */
    @Scheduled(fixedDelayString = "${app-session.grace-cleanup-interval}")
    @Transactional
    public void clearExpiredGraceCopies() {
        refreshTokenRepository.clearGraceCopiesUsedBefore(LocalDateTime.now(clock).minus(ROTATION_GRACE));
    }

    private String rotate(RefreshToken token, String rawToken, LocalDateTime now) {
        String nextToken = issueRefreshToken(token.getUserId(), token.getFamilyId());
        OAuthTokenEncryptor.Encrypted copy = graceCipher.encrypt(nextToken, rawToken);
        token.markUsed(now, copy.ciphertext(), copy.iv());
        refreshTokenRepository.save(token);
        return nextToken;
    }

    private String findGraceCopy(RefreshToken token, String rawToken, LocalDateTime now) {
        boolean isWithinGrace = !token.getUsedAt().plus(ROTATION_GRACE).isBefore(now);
        if (isWithinGrace && token.getGraceCiphertext() != null) {
            return graceCipher.decrypt(
                    new OAuthTokenEncryptor.Encrypted(token.getGraceCiphertext(), token.getGraceIv()), rawToken);
        }
        // 使い終わったトークンが後から使われた = 盗まれた恐れがあるので、その端末をログアウトさせる
        refreshTokenRepository.revokeByFamilyId(token.getFamilyId(), now);
        securityAuditLogger.logWarn(SecurityAuditLogger.Event.REFRESH_TOKEN_REUSED,
                Map.of("user_id", token.getUserId()));
        throw invalidToken();
    }

    private String issueRefreshToken(Long userId, UUID familyId) {
        String rawToken = TokenGenerator.generateSecureToken();
        LocalDateTime now = LocalDateTime.now(clock);
        refreshTokenRepository.save(new RefreshToken(
                TokenHasher.sha256Hex(rawToken), userId, familyId, now, now.plus(REFRESH_TOKEN_TTL)));
        return rawToken;
    }

    private String createAccessToken(User user) {
        return jwtService.generateAppToken(user.getEmail(), CodeConstants.roleToJwtString(user.getRole()));
    }

    private static boolean canUseApp(User user) {
        return user.getDeletedAt() == null
                && !hasRole(user, CodeConstants.ROLE_SUSPENDED)
                && !hasRole(user, CodeConstants.ROLE_ADMIN);
    }

    private static boolean hasRole(User user, int role) {
        return Integer.valueOf(role).equals(user.getRole());
    }

    private static InvalidRefreshTokenException invalidToken() {
        return new InvalidRefreshTokenException("更新用トークンが無効です");
    }
}
