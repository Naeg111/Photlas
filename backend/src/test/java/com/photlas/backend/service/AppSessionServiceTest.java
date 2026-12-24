package com.photlas.backend.service;

import com.photlas.backend.dto.AppSessionTokens;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AccountSuspendedException;
import com.photlas.backend.exception.AdminAppLoginNotAllowedException;
import com.photlas.backend.exception.InvalidRefreshTokenException;
import com.photlas.backend.exception.UnauthorizedException;
import com.photlas.backend.repository.RefreshTokenRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.util.SecurityAuditLogger;
import com.photlas.backend.util.TokenHasher;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Spec#163: アプリのログインの維持（更新用トークンの発行・取り替え・無効化）のテスト。 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class AppSessionServiceTest {

    @Autowired
    private AppSessionService appSessionService;
    @Autowired
    private RefreshTokenRepository refreshTokenRepository;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private JwtService jwtService;
    @Autowired
    private TokenCleanupService tokenCleanupService;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private RefreshTokenGraceCipher graceCipher;
    @Autowired
    private RefreshRateLimiter refreshRateLimiter;
    @Autowired
    private RowLockService rowLockService;
    @Autowired
    private SecurityAuditLogger securityAuditLogger;
    @Autowired
    private EntityManager entityManager;

    private User user;

    @BeforeEach
    void setUp() {
        user = saveUser("app-session@example.com", CodeConstants.ROLE_USER);
    }

    @Test
    @DisplayName("Spec#163 - アプリの通行証は1時間で切れる")
    void testStart_AccessTokenExpiresInOneHour() {
        AppSessionTokens tokens = appSessionService.start(user);

        long lifetimeMillis = jwtService.extractClaim(tokens.token(),
                claims -> claims.getExpiration().getTime() - claims.getIssuedAt().getTime());
        assertThat(lifetimeMillis).isEqualTo(3_600_000L);
        assertThat(jwtService.extractUsername(tokens.token())).isEqualTo(user.getEmail());
    }

    @Test
    @DisplayName("Spec#163 - 更新用トークンはハッシュで保存し、期限は90日後にする")
    void testStart_StoresOnlyHash() {
        AppSessionTokens tokens = appSessionService.start(user);
        refreshTokenRepository.flush();

        LocalDateTime expiresAt = jdbcTemplate.queryForObject(
                "SELECT expires_at FROM refresh_tokens WHERE token_hash = ?",
                LocalDateTime.class, TokenHasher.sha256Hex(tokens.refreshToken()));
        assertThat(expiresAt).isBetween(LocalDateTime.now().plusDays(90).minusMinutes(1),
                LocalDateTime.now().plusDays(90).plusMinutes(1));
        assertThat(countRows("token_hash = '" + tokens.refreshToken() + "'")).isZero();
    }

    @Test
    @DisplayName("Spec#163 - 停止中の人と管理者には発行しない")
    void testStart_RejectsSuspendedAndAdmin() {
        User suspended = saveUser("suspended@example.com", CodeConstants.ROLE_SUSPENDED);
        User admin = saveUser("admin@example.com", CodeConstants.ROLE_ADMIN);

        assertThatThrownBy(() -> appSessionService.start(suspended))
                .isInstanceOf(AccountSuspendedException.class);
        assertThatThrownBy(() -> appSessionService.start(admin))
                .isInstanceOf(AdminAppLoginNotAllowedException.class);
    }

    @Test
    @DisplayName("Spec#163 - SNS だけで登録した、パスワードのない人にも発行する")
    void testStart_UserWithoutPassword() {
        user.setPasswordHash(null);
        userRepository.saveAndFlush(user);

        assertThat(appSessionService.start(user).refreshToken()).isNotBlank();
    }

    @Test
    @DisplayName("Spec#163 - 本人確認のあとでパスワードが変わっていたら、発行しない")
    void testStart_PasswordChangedAfterVerification_Rejected() {
        jdbcTemplate.update("UPDATE users SET password_hash = 'changed' WHERE id = ?", user.getId());

        assertThatThrownBy(() -> appSessionService.start(user)).isInstanceOf(UnauthorizedException.class);
        assertThat(countRows("TRUE")).isZero();
    }

    @Test
    @DisplayName("Spec#163 - 取り直すと新しい更新用トークンに替わり、その新しいトークンも使える")
    void testRefresh_RotatesToken() {
        AppSessionTokens first = appSessionService.start(user);

        AppSessionTokens second = appSessionService.refresh(first.refreshToken());
        AppSessionTokens third = appSessionService.refresh(second.refreshToken());

        assertThat(second.refreshToken()).isNotEqualTo(first.refreshToken());
        assertThat(third.refreshToken()).isNotEqualTo(second.refreshToken());
        assertThat(jwtService.isTokenValid(second.token(), user.getEmail())).isTrue();
    }

    @Test
    @DisplayName("Spec#163 - 取り替えから60秒以内は、古いトークンでも同じ新しいトークンを返す")
    void testRefresh_WithinGrace_ReturnsSameToken() {
        AppSessionTokens first = appSessionService.start(user);
        AppSessionTokens second = appSessionService.refresh(first.refreshToken());
        ageUsedAt(first.refreshToken(), 55);

        AppSessionTokens retried = appSessionService.refresh(first.refreshToken());

        assertThat(retried.refreshToken()).isEqualTo(second.refreshToken());
    }

    @Test
    @DisplayName("Spec#163 - 猶予は取り替えからちょうど60秒までで、それを少しでも過ぎたら断る")
    void testRefresh_GraceBoundary() {
        AppSessionTokens first = appSessionService.start(user);
        AppSessionTokens second = appSessionService.refresh(first.refreshToken());
        LocalDateTime usedAt = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        refreshTokenRepository.flush();
        jdbcTemplate.update("UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?",
                usedAt, TokenHasher.sha256Hex(first.refreshToken()));

        AppSessionTokens atLimit = serviceAt(usedAt.plusSeconds(60)).refresh(first.refreshToken());
        assertThat(atLimit.refreshToken()).isEqualTo(second.refreshToken());

        AppSessionService justAfterLimit = serviceAt(usedAt.plusSeconds(60).plus(1, ChronoUnit.MICROS));
        assertThatThrownBy(() -> justAfterLimit.refresh(first.refreshToken()))
                .isInstanceOf(InvalidRefreshTokenException.class);
    }

    @Test
    @DisplayName("Spec#163 - 60秒を過ぎて古いトークンが使われたら、その端末だけをすべて無効にする")
    void testRefresh_ReuseAfterGrace_RevokesFamilyOnly() {
        AppSessionTokens first = appSessionService.start(user);
        AppSessionTokens second = appSessionService.refresh(first.refreshToken());
        AppSessionTokens otherDevice = appSessionService.start(user);
        ageUsedAt(first.refreshToken(), 61);

        assertRefreshRejected(first.refreshToken());

        assertRefreshRejected(second.refreshToken());
        assertThat(appSessionService.refresh(otherDevice.refreshToken())).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - 期限切れ・知らない更新用トークンは使えない")
    void testRefresh_ExpiredOrUnknown_Rejected() {
        AppSessionTokens tokens = appSessionService.start(user);
        refreshTokenRepository.flush();
        jdbcTemplate.update("UPDATE refresh_tokens SET expires_at = ? WHERE token_hash = ?",
                LocalDateTime.now().minusSeconds(1), TokenHasher.sha256Hex(tokens.refreshToken()));

        assertRefreshRejected(tokens.refreshToken());
        assertRefreshRejected("unknown-token");
    }

    @Test
    @DisplayName("Spec#163 - 停止・退会・管理者になった人は取り直せない")
    void testRefresh_IneligibleUser_Rejected() {
        AppSessionTokens tokens = appSessionService.start(user);
        user.setRole(CodeConstants.ROLE_SUSPENDED);
        assertRefreshRejected(tokens.refreshToken());

        user.setRole(CodeConstants.ROLE_ADMIN);
        assertRefreshRejected(tokens.refreshToken());

        user.setRole(CodeConstants.ROLE_USER);
        user.setDeletedAt(LocalDateTime.now());
        assertRefreshRejected(tokens.refreshToken());
    }

    @Test
    @DisplayName("Spec#163 - ログアウトは、その端末だけを無効にする")
    void testEnd_RevokesOnlyThatDevice() {
        AppSessionTokens phone = appSessionService.start(user);
        AppSessionTokens tablet = appSessionService.start(user);

        appSessionService.end(phone.refreshToken());
        appSessionService.end("unknown-token");

        assertRefreshRejected(phone.refreshToken());
        assertThat(appSessionService.refresh(tablet.refreshToken())).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - 取り直しと入れ違いに、取り替える前のトークンでログアウトしても、新しいトークンを残さない")
    void testEnd_WithReplacedToken_RevokesNewToken() {
        AppSessionTokens replaced = appSessionService.start(user);
        AppSessionTokens latest = appSessionService.refresh(replaced.refreshToken());

        appSessionService.end(replaced.refreshToken());

        assertRefreshRejected(latest.refreshToken());
    }

    @Test
    @DisplayName("Spec#163 - すべての端末を無効にすると、猶予の控えも消える")
    void testRevokeAll_RevokesEveryDeviceAndClearsGraceCopy() {
        AppSessionTokens phone = appSessionService.start(user);
        AppSessionTokens rotated = appSessionService.refresh(phone.refreshToken());
        AppSessionTokens tablet = appSessionService.start(user);

        appSessionService.revokeAll(user.getId());

        assertRefreshRejected(phone.refreshToken());
        assertRefreshRejected(rotated.refreshToken());
        assertRefreshRejected(tablet.refreshToken());
        assertThat(countRows("grace_ciphertext IS NOT NULL")).isZero();
    }

    @Test
    @DisplayName("Spec#163 - 定期処理は、60秒を過ぎた控えだけを消す")
    void testClearExpiredGraceCopies() {
        AppSessionTokens old = appSessionService.start(user);
        appSessionService.refresh(old.refreshToken());
        AppSessionTokens recent = appSessionService.start(user);
        appSessionService.refresh(recent.refreshToken());
        ageUsedAt(old.refreshToken(), 61);

        appSessionService.clearExpiredGraceCopies();

        assertThat(countRows("grace_ciphertext IS NOT NULL")).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#163 - 定期処理は、期限切れのトークンだけを消し、使用済みでも期限内のものは残す")
    void testCleanup_DeletesOnlyExpiredTokens() {
        AppSessionTokens expired = appSessionService.start(user);
        AppSessionTokens used = appSessionService.start(user);
        appSessionService.refresh(used.refreshToken());
        refreshTokenRepository.flush();
        jdbcTemplate.update("UPDATE refresh_tokens SET expires_at = ? WHERE token_hash = ?",
                LocalDateTime.now().minusSeconds(1), TokenHasher.sha256Hex(expired.refreshToken()));

        tokenCleanupService.cleanupExpiredTokens();

        assertThat(countRows("TRUE")).isEqualTo(2);
        assertThat(countRows("used_at IS NOT NULL")).isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#163 - ユーザーを物理削除すると、更新用トークンも消える")
    void testUserDeletion_CascadesToTokens() {
        appSessionService.start(user);
        refreshTokenRepository.flush();

        jdbcTemplate.update("DELETE FROM users WHERE id = ?", user.getId());

        assertThat(countRows("TRUE")).isZero();
    }

    /** 時計だけを指定した時刻で止めたサービスを作る。 */
    private AppSessionService serviceAt(LocalDateTime now) {
        ZoneId zone = ZoneId.systemDefault();
        return new AppSessionService(refreshTokenRepository, graceCipher, refreshRateLimiter, rowLockService,
                jwtService, securityAuditLogger, entityManager, Clock.fixed(now.atZone(zone).toInstant(), zone));
    }

    private void assertRefreshRejected(String refreshToken) {
        assertThatThrownBy(() -> appSessionService.refresh(refreshToken))
                .isInstanceOf(InvalidRefreshTokenException.class);
    }

    /** 取り替えた時刻を、指定した秒数だけ前にずらす。 */
    private void ageUsedAt(String refreshToken, int seconds) {
        refreshTokenRepository.flush();
        jdbcTemplate.update("UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?",
                LocalDateTime.now().minusSeconds(seconds), TokenHasher.sha256Hex(refreshToken));
    }

    private int countRows(String condition) {
        refreshTokenRepository.flush();
        return jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = " + user.getId() + " AND " + condition,
                Integer.class);
    }

    private User saveUser(String email, Integer role) {
        User newUser = new User("appuser", email, "hashed", role);
        newUser.setEmailVerified(true);
        return userRepository.saveAndFlush(newUser);
    }
}
