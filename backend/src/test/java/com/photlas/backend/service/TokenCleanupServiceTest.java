package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.OAuthLinkConfirmation;
import com.photlas.backend.entity.OAuthProvider;
import com.photlas.backend.entity.PasswordResetToken;
import com.photlas.backend.entity.EmailVerificationToken;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.EmailVerificationTokenRepository;
import com.photlas.backend.repository.OAuthLinkConfirmationRepository;
import com.photlas.backend.repository.PasswordResetTokenRepository;
import com.photlas.backend.repository.PasswordSetupCodeRepository;
import com.photlas.backend.repository.UserRepository;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Date;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 期限切れトークンの自動クリーンアップのテスト
 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
public class TokenCleanupServiceTest {

    @Autowired
    private PasswordResetTokenRepository passwordResetTokenRepository;

    @Autowired
    private EmailVerificationTokenRepository emailVerificationTokenRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private OAuthLinkConfirmationRepository oauthLinkConfirmationRepository;

    @Autowired
    private PasswordSetupCodeRepository passwordSetupCodeRepository;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private TokenCleanupService tokenCleanupService;

    private User testUser;

    @BeforeEach
    void setUp() {
        passwordResetTokenRepository.deleteAll();
        emailVerificationTokenRepository.deleteAll();
        userRepository.deleteAll();

        testUser = new User();
        testUser.setUsername("testuser");
        testUser.setEmail("test@example.com");
        testUser.setPasswordHash("hashed");
        testUser.setRole(CodeConstants.ROLE_USER);
        testUser = userRepository.save(testUser);
    }

    @Test
    @DisplayName("期限切れのパスワードリセットトークンが削除される")
    void testCleanup_ExpiredPasswordResetToken_IsDeleted() {
        // 1時間前に期限切れのトークンを作成
        Date expiredDate = new Date(System.currentTimeMillis() - 60 * 60 * 1000);
        PasswordResetToken token = new PasswordResetToken(testUser.getId(), "expired-token", expiredDate);
        passwordResetTokenRepository.save(token);

        tokenCleanupService.cleanupExpiredTokens();

        assertTrue(passwordResetTokenRepository.findByToken("expired-token").isEmpty(),
                "期限切れトークンが削除されている");
    }

    @Test
    @DisplayName("有効期限内のパスワードリセットトークンは削除されない")
    void testCleanup_ValidPasswordResetToken_IsNotDeleted() {
        // 30分後に期限切れのトークンを作成
        Date futureDate = new Date(System.currentTimeMillis() + 30 * 60 * 1000);
        PasswordResetToken token = new PasswordResetToken(testUser.getId(), "valid-token", futureDate);
        passwordResetTokenRepository.save(token);

        tokenCleanupService.cleanupExpiredTokens();

        assertTrue(passwordResetTokenRepository.findByToken("valid-token").isPresent(),
                "有効期限内のトークンは残っている");
    }

    @Test
    @DisplayName("Spec#163 - パスワードの設定の確認コードは、期限が切れたら削除され、期限内なら残る")
    void testCleanup_PasswordSetupCode_DeletedOnlyWhenExpired() {
        passwordSetupCodeRepository.replace(testUser.getId(), "hash", LocalDateTime.now().plusMinutes(1));
        tokenCleanupService.cleanupExpiredTokens();
        assertTrue(passwordSetupCodeRepository.existsById(testUser.getId()));

        passwordSetupCodeRepository.replace(testUser.getId(), "hash", LocalDateTime.now().minusMinutes(1));
        tokenCleanupService.cleanupExpiredTokens();
        assertFalse(passwordSetupCodeRepository.existsById(testUser.getId()));
    }

    @Test
    @DisplayName("Spec#163 - 使い終わった連携の確認の記録は削除され、確認待ちの記録は残る")
    void testCleanup_ConsumedLinkConfirmation_IsDeleted() {
        OAuthLinkConfirmation consumed = saveLinkConfirmation("a");
        consumed.setConsumedAt(LocalDateTime.now());
        oauthLinkConfirmationRepository.save(consumed);
        OAuthLinkConfirmation waiting = saveLinkConfirmation("b");

        tokenCleanupService.cleanupExpiredTokens();
        entityManager.clear();

        assertTrue(oauthLinkConfirmationRepository.findById(consumed.getId()).isEmpty());
        assertTrue(oauthLinkConfirmationRepository.findById(waiting.getId()).isPresent());
    }

    private OAuthLinkConfirmation saveLinkConfirmation(String hashCharacter) {
        OAuthLinkConfirmation record = new OAuthLinkConfirmation();
        record.setTokenHash(hashCharacter.repeat(64));
        record.setUserId(testUser.getId());
        record.setProviderCode(OAuthProvider.GOOGLE.getCode());
        record.setProviderUserId("google-user");
        record.setProviderEmail(testUser.getEmail());
        record.setExpiresAt(LocalDateTime.now().plusMinutes(5));
        return oauthLinkConfirmationRepository.save(record);
    }

    @Test
    @DisplayName("期限切れのメール認証トークンが削除される")
    void testCleanup_ExpiredEmailVerificationToken_IsDeleted() {
        Date expiredDate = new Date(System.currentTimeMillis() - 60 * 60 * 1000);
        EmailVerificationToken token = new EmailVerificationToken(testUser.getId(), "expired-email-token", expiredDate);
        emailVerificationTokenRepository.save(token);

        tokenCleanupService.cleanupExpiredTokens();

        assertTrue(emailVerificationTokenRepository.findByToken("expired-email-token").isEmpty(),
                "期限切れメール認証トークンが削除されている");
    }
}
