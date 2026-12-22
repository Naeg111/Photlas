package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.PasswordSetupCodeRepository;
import com.photlas.backend.repository.UserRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.mail.MailSendException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Spec#163: 確認コードのサービスのうち、DB の障害など、API のテストでは起こせない場合のテスト。 */
@ExtendWith(MockitoExtension.class)
class PasswordSetupCodeServiceTest {

    private static final String EMAIL = "user@example.com";
    private static final Long USER_ID = 42L;

    @Mock
    private UserRepository userRepository;
    @Mock
    private PasswordSetupCodeRepository passwordSetupCodeRepository;
    @Mock
    private PasswordEncoder passwordEncoder;
    @Mock
    private RowLockService rowLockService;
    @Mock
    private DailyQuotaService dailyQuotaService;
    @Mock
    private EmailTemplateService emailTemplateService;
    @Mock
    private EmailService emailService;
    @Mock
    private PlatformTransactionManager transactionManager;

    @Test
    @DisplayName("Spec#163 - 送れなかったコードを消せなくても、元のメールのエラーを返す。コードが残るので、回数は戻さない")
    void testSendCode_CleanupFailure_KeepsMailError() {
        User user = new User("taro", EMAIL, null, CodeConstants.ROLE_USER);
        user.setId(USER_ID);
        when(userRepository.findByEmail(EMAIL)).thenReturn(Optional.of(user));
        when(rowLockService.lockUser(USER_ID)).thenReturn(user);
        when(dailyQuotaService.tryConsume(any(), eq(USER_ID), anyInt())).thenReturn(true);
        MailSendException mailError = new MailSendException("SMTP error");
        doThrow(mailError).when(emailService).send(any(), any(), any());
        doThrow(new DataAccessResourceFailureException("DB error"))
                .when(passwordSetupCodeRepository).deleteUnsent(anyLong(), any());

        assertThatThrownBy(() -> createService().sendCode(EMAIL)).isSameAs(mailError);

        verify(dailyQuotaService, never()).cancelLatest(any(), any());
    }

    private PasswordSetupCodeService createService() {
        return new PasswordSetupCodeService(userRepository, passwordSetupCodeRepository, passwordEncoder,
                rowLockService, dailyQuotaService, emailTemplateService, emailService, transactionManager,
                Clock.systemDefaultZone());
    }
}
