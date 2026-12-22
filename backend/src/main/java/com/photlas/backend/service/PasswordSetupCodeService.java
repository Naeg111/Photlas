package com.photlas.backend.service;

import com.photlas.backend.entity.PasswordSetupCode;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ConflictException;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.QuotaExceededException;
import com.photlas.backend.exception.UnauthorizedException;
import com.photlas.backend.repository.PasswordSetupCodeRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.util.TokenGenerator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Optional;

/**
 * Spec#163: 初回パスワード設定の前に、メールの確認コードで本人か確かめるサービス。
 * 通行証だけで設定できると、通行証を盗んだ人がパスワードを設定して、ログインし続けられるようになるため。
 */
@Service
public class PasswordSetupCodeService {

    private static final Logger logger = LoggerFactory.getLogger(PasswordSetupCodeService.class);
    /** 変えるときは、画面とメールの文言（「10分」）も直すこと（ずれるとテストが失敗する） */
    static final Duration CODE_LIFETIME = Duration.ofMinutes(10);
    /**
     * 1人が直近24時間に送れる回数。
     * 送り直すと間違えた回数は0に戻るので、コードを試せるのは24時間で最大50回（10回 × 5回）。100万通りあるので、まず当たらない。
     */
    private static final int DAILY_SEND_LIMIT = 10;
    private static final DailyQuotaType QUOTA_TYPE = DailyQuotaType.PASSWORD_SETUP_CODE;
    private static final String MAIL_TEMPLATE = "email.passwordSetupCode";
    private static final String ERROR_USER_NOT_FOUND = "ユーザーが見つかりません";

    private final UserRepository userRepository;
    private final PasswordSetupCodeRepository passwordSetupCodeRepository;
    private final PasswordEncoder passwordEncoder;
    private final RowLockService rowLockService;
    private final DailyQuotaService dailyQuotaService;
    private final EmailTemplateService emailTemplateService;
    private final EmailService emailService;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    public PasswordSetupCodeService(
            UserRepository userRepository,
            PasswordSetupCodeRepository passwordSetupCodeRepository,
            PasswordEncoder passwordEncoder,
            RowLockService rowLockService,
            DailyQuotaService dailyQuotaService,
            EmailTemplateService emailTemplateService,
            EmailService emailService,
            PlatformTransactionManager transactionManager,
            Clock clock) {
        this.userRepository = userRepository;
        this.passwordSetupCodeRepository = passwordSetupCodeRepository;
        this.passwordEncoder = passwordEncoder;
        this.rowLockService = rowLockService;
        this.dailyQuotaService = dailyQuotaService;
        this.emailTemplateService = emailTemplateService;
        this.emailService = emailService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    /**
     * 新しい確認コードを、本人のメールアドレスに送る。前に送ったコードは、送れなかったときも使えなくなる。
     *
     * <p>メールの送信は時間がかかるため、DB の接続やロックを使い続けないよう、保存を終えてから送る。</p>
     *
     * @param email ログイン中のユーザーのメールアドレス
     * @throws UnauthorizedException  ユーザーが存在しない場合
     * @throws ConflictException      パスワードがすでに設定されている場合
     * @throws QuotaExceededException 24時間に送れる回数の上限に達している場合
     */
    public void sendCode(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UnauthorizedException(ERROR_USER_NOT_FOUND));
        String code = TokenGenerator.generateSixDigitCode();
        String codeHash = passwordEncoder.encode(code);

        // パスワードの有無は、ここで読んだ値ではなく、ロックしてから読み直した値で確かめる
        transactionTemplate.executeWithoutResult(status -> replaceCode(user.getId(), codeHash));
        try {
            sendMail(user, code);
        } catch (RuntimeException e) {
            cancelUnsentCode(user.getId(), codeHash);
            throw e;
        }
    }

    /**
     * 確認コードを確かめ、合っていれば使えなくする。違っていれば、間違えた回数を数える。
     *
     * <p>同時に何回も試して回数の上限をすり抜けられないよう、ユーザーの行をロックした中で呼ぶこと。
     * 呼び出し元は、false のときに回数の記録が取り消されないようにすること。</p>
     *
     * @param userId ユーザー ID
     * @param code   入力された確認コード
     * @return 合っていれば true。違う・期限切れ・使用済み・間違えすぎなら false
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean consume(Long userId, String code) {
        Optional<PasswordSetupCode> usableCode = passwordSetupCodeRepository.findById(userId)
                .filter(saved -> saved.isUsable(LocalDateTime.now(clock)));
        if (usableCode.isEmpty()) {
            return false;
        }
        PasswordSetupCode savedCode = usableCode.get();
        if (!passwordEncoder.matches(code, savedCode.getCodeHash())) {
            savedCode.recordFailure();
            passwordSetupCodeRepository.save(savedCode);
            return false;
        }
        passwordSetupCodeRepository.delete(savedCode);
        return true;
    }

    /** コードを確かめている途中で差し替えると、新しいコードが古いコードで上書きされるため、ユーザーの行をロックして待つ。 */
    private void replaceCode(Long userId, String codeHash) {
        if (rowLockService.lockUser(userId).getPasswordHash() != null) {
            throw new ConflictException(ErrorCodes.PASSWORD_ALREADY_SET, "パスワードは既に設定されています");
        }
        consumeDailyQuota(userId);
        passwordSetupCodeRepository.replace(userId, codeHash, LocalDateTime.now(clock).plus(CODE_LIFETIME));
    }

    private void consumeDailyQuota(Long userId) {
        if (!dailyQuotaService.tryConsume(QUOTA_TYPE, userId, DAILY_SEND_LIMIT)) {
            throw new QuotaExceededException(QUOTA_TYPE.getExceededErrorCode(),
                    dailyQuotaService.getUsage(QUOTA_TYPE, userId).secondsUntilNextSlot());
        }
    }

    private void sendMail(User user, String code) {
        emailService.send(user.getEmail(),
                emailTemplateService.subject(MAIL_TEMPLATE, user),
                emailTemplateService.body(MAIL_TEMPLATE, user, code));
    }

    /**
     * メールの障害が続いたときに、1通も届かないまま上限に達しないよう、送れなかった分は数えない。
     * コードも消す。残すと、障害の間は送る回数の上限が効かず、何度も当てずっぽうで試せてしまうため。
     * 消せなかったときは回数を戻さず、元のメールのエラーが隠れないよう、記録だけ残す。
     */
    private void cancelUnsentCode(Long userId, String codeHash) {
        try {
            passwordSetupCodeRepository.deleteUnsent(userId, codeHash);
            dailyQuotaService.cancelLatest(QUOTA_TYPE, userId);
        } catch (RuntimeException e) {
            logger.error("送れなかった確認コードを消せませんでした: userId={}", userId, e);
        }
    }
}
