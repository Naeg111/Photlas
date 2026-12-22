package com.photlas.backend.service;

import com.photlas.backend.repository.AuthExchangeCodeRepository;
import com.photlas.backend.repository.EmailChangeTokenRepository;
import com.photlas.backend.repository.EmailVerificationTokenRepository;
import com.photlas.backend.repository.OAuthLinkConfirmationRepository;
import com.photlas.backend.repository.PasswordResetTokenRepository;
import com.photlas.backend.repository.PasswordSetupCodeRepository;
import com.photlas.backend.repository.RefreshTokenRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.Date;

/**
 * 期限切れトークンの自動クリーンアップサービス
 * 1時間ごとに、期限切れのパスワードリセット・メール認証・メールアドレス変更・更新用トークンと、
 * SNS ログインの使い捨てコード・連携の確認用トークン・パスワードの設定の確認コードを削除する。
 */
@Service
public class TokenCleanupService {

    private static final Logger logger = LoggerFactory.getLogger(TokenCleanupService.class);

    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final EmailVerificationTokenRepository emailVerificationTokenRepository;
    private final EmailChangeTokenRepository emailChangeTokenRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthExchangeCodeRepository authExchangeCodeRepository;
    private final OAuthLinkConfirmationRepository oauthLinkConfirmationRepository;
    private final PasswordSetupCodeRepository passwordSetupCodeRepository;
    private final Clock clock;

    public TokenCleanupService(
            PasswordResetTokenRepository passwordResetTokenRepository,
            EmailVerificationTokenRepository emailVerificationTokenRepository,
            EmailChangeTokenRepository emailChangeTokenRepository,
            RefreshTokenRepository refreshTokenRepository,
            AuthExchangeCodeRepository authExchangeCodeRepository,
            OAuthLinkConfirmationRepository oauthLinkConfirmationRepository,
            PasswordSetupCodeRepository passwordSetupCodeRepository,
            Clock clock) {
        this.passwordResetTokenRepository = passwordResetTokenRepository;
        this.emailVerificationTokenRepository = emailVerificationTokenRepository;
        this.emailChangeTokenRepository = emailChangeTokenRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.authExchangeCodeRepository = authExchangeCodeRepository;
        this.oauthLinkConfirmationRepository = oauthLinkConfirmationRepository;
        this.passwordSetupCodeRepository = passwordSetupCodeRepository;
        this.clock = clock;
    }

    /**
     * 期限切れトークンを削除する
     * 1時間ごとに自動実行される
     */
    @Scheduled(fixedRate = 3600000)
    @Transactional
    public void cleanupExpiredTokens() {
        Date now = new Date();
        LocalDateTime localNow = LocalDateTime.now(clock);

        passwordResetTokenRepository.deleteByExpiryDateBefore(now);
        emailVerificationTokenRepository.deleteByExpiryDateBefore(now);
        emailChangeTokenRepository.deleteByExpiryDateBefore(now);
        refreshTokenRepository.deleteExpired(localNow);
        authExchangeCodeRepository.deleteExpired(localNow);
        oauthLinkConfirmationRepository.deleteExpiredOrConsumed(localNow);
        passwordSetupCodeRepository.deleteExpired(localNow);

        logger.info("期限切れトークンのクリーンアップを実行しました");
    }
}
