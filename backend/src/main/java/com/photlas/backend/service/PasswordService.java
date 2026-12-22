package com.photlas.backend.service;

import com.photlas.backend.dto.SetInitialPasswordRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.PasswordResetToken;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ConflictException;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.exception.UnauthorizedException;
import com.photlas.backend.repository.PasswordResetTokenRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.util.TokenGenerator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;
import java.util.Optional;

/**
 * パスワードサービス
 * パスワードリセット、パスワード変更のビジネスロジックを提供する。
 */
@Service
public class PasswordService {

    private static final Logger logger = LoggerFactory.getLogger(PasswordService.class);
    private static final int PASSWORD_RESET_TOKEN_EXPIRATION_MINUTES = 30;
    private static final String ERROR_USER_NOT_FOUND = "ユーザーが見つかりません";

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final EmailService emailService;
    private final EmailTemplateService emailTemplateService;
    private final AppSessionService appSessionService;
    private final RowLockService rowLockService;
    private final PasswordSetupCodeService passwordSetupCodeService;

    @Value("${app.frontend-url:https://photlas.jp}")
    private String frontendUrl;

    public PasswordService(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            PasswordResetTokenRepository passwordResetTokenRepository,
            EmailService emailService,
            EmailTemplateService emailTemplateService,
            AppSessionService appSessionService,
            RowLockService rowLockService,
            PasswordSetupCodeService passwordSetupCodeService) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.passwordResetTokenRepository = passwordResetTokenRepository;
        this.emailService = emailService;
        this.emailTemplateService = emailTemplateService;
        this.appSessionService = appSessionService;
        this.rowLockService = rowLockService;
        this.passwordSetupCodeService = passwordSetupCodeService;
    }

    /**
     * パスワードリセットリクエスト処理
     *
     * @param email リセット対象のメールアドレス
     */
    @Transactional
    public void requestPasswordReset(String email) {
        Optional<User> userOptional = userRepository.findByEmail(email.toLowerCase());

        if (userOptional.isEmpty()) {
            return;
        }

        User user = userOptional.get();

        // Spec#92: 退会済みユーザーにはパスワードリセットを許可（アカウント復旧のため）
        // 停止中かつアクティブなユーザーにはリセットメールを送信しない（レスポンスは正常時と同一）
        if (user.getDeletedAt() == null && Integer.valueOf(CodeConstants.ROLE_SUSPENDED).equals(user.getRole())) {
            return;
        }

        passwordResetTokenRepository.findByUserId(user.getId()).ifPresent(
            token -> passwordResetTokenRepository.delete(token)
        );

        String token = TokenGenerator.generateSecureToken();
        Date expiryDate = new Date(System.currentTimeMillis() + PASSWORD_RESET_TOKEN_EXPIRATION_MINUTES * 60 * 1000);

        PasswordResetToken resetToken = new PasswordResetToken(user.getId(), token, expiryDate);
        passwordResetTokenRepository.save(resetToken);

        sendPasswordResetEmail(user, token);
    }

    /**
     * パスワード再設定処理
     *
     * @param token トークン
     * @param newPassword 新しいパスワード
     */
    @Transactional
    public void resetPassword(String token, String newPassword) {
        Optional<PasswordResetToken> tokenOptional = passwordResetTokenRepository.findByToken(token);
        if (tokenOptional.isEmpty()) {
            throw new InvalidRequestException(ErrorCodes.INVALID_TOKEN, "トークンが無効または期限切れです");
        }

        PasswordResetToken resetToken = tokenOptional.get();

        if (resetToken.getExpiryDate().before(new Date())) {
            passwordResetTokenRepository.delete(resetToken);
            throw new InvalidRequestException(ErrorCodes.INVALID_TOKEN, "トークンが無効または期限切れです");
        }

        Optional<User> userOptional = userRepository.findById(resetToken.getUserId());
        if (userOptional.isEmpty()) {
            throw new InvalidRequestException(ErrorCodes.USER_NOT_FOUND, ERROR_USER_NOT_FOUND);
        }

        User user = userOptional.get();

        String hashedPassword = passwordEncoder.encode(newPassword);
        user.setPasswordHash(hashedPassword);
        userRepository.save(user);
        appSessionService.revokeAll(user.getId());

        passwordResetTokenRepository.delete(resetToken);

        sendPasswordChangedNotification(user.getEmail(), user);
    }

    /**
     * Spec#81 Phase 4e: OAuth のみユーザー向けの初回パスワード設定。
     *
     * <p>password_hash が null のユーザーが任意でパスワードを追加するときに使う。
     * 成功時は {@code password_recommendation_dismissed_at} を NULL に明示リセット
     * （Round 12 / Q8、将来の条件変更に備えて明示クリア）。
     *
     * <p>Spec#163: 確認コードを間違えた回数は、例外を投げても取り消さない（{@code noRollbackFor}）。
     *
     * @param email   対象ユーザーのメールアドレス
     * @param request 新しく設定するパスワードと、メールに届いた確認コード
     * @throws UnauthorizedException   ユーザーが存在しない場合
     * @throws ConflictException       既に password_hash が設定されている場合
     * @throws InvalidRequestException 確認コードが無効な場合
     */
    @Transactional(noRollbackFor = InvalidRequestException.class)
    public void setInitialPassword(String email, SetInitialPasswordRequest request) {
        Long userId = userRepository.findByEmail(email)
                .map(User::getId)
                .orElseThrow(() -> new UnauthorizedException(ERROR_USER_NOT_FOUND));
        // Spec#163: 同時に2回送られても先に設定したパスワードを上書きしないよう、行をロックしてから有無を確かめる
        User user = rowLockService.lockUser(userId);

        if (user.getPasswordHash() != null) {
            throw new ConflictException(ErrorCodes.PASSWORD_ALREADY_SET, "パスワードは既に設定されています。変更するには updatePassword を使用してください。");
        }

        if (!passwordSetupCodeService.consume(userId, request.getCode())) {
            throw new InvalidRequestException(ErrorCodes.PASSWORD_CODE_INVALID, "確認コードが無効または期限切れです");
        }

        user.setPasswordHash(passwordEncoder.encode(request.getPassword()));
        // Round 12 / Q8: password_hash != null となりバナー表示条件を満たさなくなるが、
        // 将来の条件変更に備えて dismissed_at を明示クリア
        user.setPasswordRecommendationDismissedAt(null);
        userRepository.save(user);
        appSessionService.revokeAll(user.getId());

        sendPasswordSetNotification(user);
    }

    /**
     * パスワード変更
     *
     * @param email ログイン中ユーザーのメールアドレス
     * @param currentPassword 現在のパスワード
     * @param newPassword 新しいパスワード
     */
    @Transactional
    public void updatePassword(String email, String currentPassword, String newPassword) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UnauthorizedException(ERROR_USER_NOT_FOUND));

        // Spec#81 Phase 4e: OAuth のみユーザー (password_hash == null) は updatePassword 不可。
        // setInitialPassword を使うよう案内する専用エラー。
        if (user.getPasswordHash() == null) {
            throw new UnauthorizedException("パスワード未設定のアカウントです。初回パスワード設定を使用してください。");
        }

        if (!passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
            throw new UnauthorizedException("現在のパスワードが正しくありません");
        }

        String hashedPassword = passwordEncoder.encode(newPassword);
        user.setPasswordHash(hashedPassword);
        userRepository.save(user);
        appSessionService.revokeAll(user.getId());

        sendPasswordChangedNotification(email, user);
    }

    /**
     * Spec#113 グループ C: パスワード変更完了の通知メールを送信。
     */
    private void sendPasswordChangedNotification(String email, User user) {
        sendNotification(email, user, "email.passwordChanged", displayNameOf(user));
    }

    /**
     * Spec#163: 初回のパスワード設定の通知メールを送信。
     * Apple でメールを非公開にした人は転送用アドレスを覚えていないので、ログインに使うメールアドレスも書く。
     */
    private void sendPasswordSetNotification(User user) {
        sendNotification(user.getEmail(), user, "email.passwordSet", displayNameOf(user), user.getEmail());
    }

    /**
     * 通知メールを送信する。
     * 失敗時は WARN ログのみで業務操作は成功扱い（ユーザーは新パスワードでログインできる状態）。
     */
    private void sendNotification(String email, User user, String templateKey, Object... bodyArgs) {
        try {
            String subject = emailTemplateService.subject(templateKey, user);
            String body = emailTemplateService.body(templateKey, user, bodyArgs);
            emailService.send(email, subject, body);
        } catch (Exception e) {
            logger.warn("パスワードの通知メールの送信に失敗しました: template={} userId={} error={}",
                    templateKey, user.getId(), e.getMessage());
        }
    }

    private static String displayNameOf(User user) {
        return user.getUsername() != null ? user.getUsername() : "";
    }

    /**
     * Spec#113 グループ A: パスワードリセットメールを送信。
     * 失敗時は例外を呼び出し元へ伝播し HTTP 500 にマップされる。
     */
    private void sendPasswordResetEmail(User user, String token) {
        String link = frontendUrl + "/reset-password?token=" + token;
        String subject = emailTemplateService.subject("email.passwordReset", user);
        String body = emailTemplateService.body("email.passwordReset", user, link);
        emailService.send(user.getEmail(), subject, body);
    }
}
