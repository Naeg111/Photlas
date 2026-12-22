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
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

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

    /** 変えるときは、画面とメールの文言（「10分」）も直すこと */
    private static final Duration CODE_LIFETIME = Duration.ofMinutes(10);
    /** 1人が直近24時間に送れる回数 */
    private static final int DAILY_SEND_LIMIT = 10;
    private static final String MAIL_TEMPLATE = "email.passwordSetupCode";

    private final UserRepository userRepository;
    private final PasswordSetupCodeRepository passwordSetupCodeRepository;
    private final PasswordEncoder passwordEncoder;
    private final DailyQuotaService dailyQuotaService;
    private final EmailTemplateService emailTemplateService;
    private final EmailService emailService;
    private final Clock clock;

    public PasswordSetupCodeService(
            UserRepository userRepository,
            PasswordSetupCodeRepository passwordSetupCodeRepository,
            PasswordEncoder passwordEncoder,
            DailyQuotaService dailyQuotaService,
            EmailTemplateService emailTemplateService,
            EmailService emailService,
            Clock clock) {
        this.userRepository = userRepository;
        this.passwordSetupCodeRepository = passwordSetupCodeRepository;
        this.passwordEncoder = passwordEncoder;
        this.dailyQuotaService = dailyQuotaService;
        this.emailTemplateService = emailTemplateService;
        this.emailService = emailService;
        this.clock = clock;
    }

    /**
     * 新しい確認コードを、本人のメールアドレスに送る。前に送ったコードは使えなくなる。
     *
     * <p>メールの送信は時間がかかるため、DB の接続を使い続けないよう、トランザクションで包まない。</p>
     *
     * @param email ログイン中のユーザーのメールアドレス
     * @throws UnauthorizedException  ユーザーが存在しない場合
     * @throws ConflictException      パスワードがすでに設定されている場合
     * @throws QuotaExceededException 24時間に送れる回数の上限に達している場合
     */
    public void sendCode(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UnauthorizedException("ユーザーが見つかりません"));
        if (user.getPasswordHash() != null) {
            throw new ConflictException(ErrorCodes.PASSWORD_ALREADY_SET, "パスワードは既に設定されています");
        }
        consumeDailyQuota(user.getId());

        String code = TokenGenerator.generateSixDigitCode();
        passwordSetupCodeRepository.replace(
                user.getId(), passwordEncoder.encode(code), LocalDateTime.now(clock).plus(CODE_LIFETIME));
        emailService.send(user.getEmail(),
                emailTemplateService.subject(MAIL_TEMPLATE, user),
                emailTemplateService.body(MAIL_TEMPLATE, user, code));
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

    private void consumeDailyQuota(Long userId) {
        DailyQuotaType type = DailyQuotaType.PASSWORD_SETUP_CODE;
        if (!dailyQuotaService.tryConsume(type, userId, DAILY_SEND_LIMIT)) {
            throw new QuotaExceededException(type.getExceededErrorCode(),
                    dailyQuotaService.getUsage(type, userId).secondsUntilNextSlot());
        }
    }
}
