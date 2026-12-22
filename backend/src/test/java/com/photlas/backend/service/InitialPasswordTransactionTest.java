package com.photlas.backend.service;

import com.photlas.backend.dto.SetInitialPasswordRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ConflictException;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.support.SocialLoginTestBase;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * Spec#163: 初回パスワード設定の、保存・取り消し・同時実行のテスト。
 * 本物のコミットとロックで確かめるため、テスト全体をトランザクションで包まない。
 */
class InitialPasswordTransactionTest extends SocialLoginTestBase {

    private static final String EMAIL = "initial-password-tx@example.com";
    private static final String FIRST_PASSWORD = "FirstPassword1";
    private static final String CODE = "123456";

    @Autowired
    private PasswordService passwordService;
    @Autowired
    private PasswordSetupCodeService passwordSetupCodeService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private TransactionTemplate transactionTemplate;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private User user;

    @BeforeEach
    void setUp() {
        User newUser = new User("initialtx", EMAIL, null, CodeConstants.ROLE_USER);
        newUser.setEmailVerified(true);
        user = userRepository.saveAndFlush(newUser);
        jdbcTemplate.update("INSERT INTO password_setup_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?)",
                user.getId(), passwordEncoder.encode(CODE), LocalDateTime.now().plusMinutes(10));
    }

    @AfterEach
    void tearDown() {
        executor.shutdownNow();
        jdbcTemplate.update("DELETE FROM users WHERE id = ?", user.getId());
    }

    @Test
    @DisplayName("Spec#163 - 同時に2回送っても、先に設定したパスワードをあとの分で上書きしない")
    void testConcurrentSetInitialPassword_KeepsFirstPassword() {
        Future<?> second = transactionTemplate.execute(status -> {
            setPassword(FIRST_PASSWORD, CODE);
            return startAndExpectWaiting(() -> setPassword("SecondPassword1", CODE));
        });

        assertThatThrownBy(() -> second.get(10, TimeUnit.SECONDS))
                .isInstanceOf(ExecutionException.class)
                .hasCauseInstanceOf(ConflictException.class);
        String savedHash = userRepository.findById(user.getId()).orElseThrow().getPasswordHash();
        assertThat(passwordEncoder.matches(FIRST_PASSWORD, savedHash)).isTrue();
    }

    @Test
    @DisplayName("Spec#163 - 確認コードを間違えた回数は、400 を返しても取り消されない")
    void testWrongCode_FailureIsCommitted() {
        assertThatThrownBy(() -> setPassword(FIRST_PASSWORD, "000000")).isInstanceOf(InvalidRequestException.class);

        assertThat(jdbcTemplate.queryForObject(
                "SELECT failed_attempts FROM password_setup_codes WHERE user_id = ?", Integer.class, user.getId()))
                .isEqualTo(1);
    }

    @Test
    @DisplayName("Spec#163 - 間違えたコードを同時に5回送っても、すべて数え、そのあとは正しいコードでも設定できない")
    void testConcurrentWrongCodes_AllCounted() throws Exception {
        Callable<Void> tryWrongCode = () -> {
            setPassword(FIRST_PASSWORD, "000000");
            return null;
        };

        for (Future<Void> attempt : executor.invokeAll(Collections.nCopies(5, tryWrongCode))) {
            assertThatThrownBy(attempt::get).hasCauseInstanceOf(InvalidRequestException.class);
        }

        assertThatThrownBy(() -> setPassword(FIRST_PASSWORD, CODE)).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    @DisplayName("Spec#163 - 間違えたコードを確かめている間に送り直しても、新しいコードを古いコードで上書きしない")
    void testResendDuringVerification_NewCodeWorks() throws Exception {
        Future<?> resend = transactionTemplate.execute(status -> {
            assertThatThrownBy(() -> setPassword(FIRST_PASSWORD, "000000"))
                    .isInstanceOf(InvalidRequestException.class);
            return startAndExpectWaiting(() -> passwordSetupCodeService.sendCode(EMAIL));
        });
        resend.get(10, TimeUnit.SECONDS);

        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(emailService).send(eq(EMAIL), contains("確認コード"), body.capture());
        String newCode = body.getValue().lines().filter(line -> line.matches("\\d{6}")).findFirst().orElseThrow();
        setPassword(FIRST_PASSWORD, newCode);
        assertThat(userRepository.findById(user.getId()).orElseThrow().getPasswordHash()).isNotNull();
    }

    @Test
    @DisplayName("Spec#163 - パスワードを設定している間に送り直しても、設定が終わったあとなので、コードを送らずに断る")
    void testResendDuringSetPassword_Rejected() {
        Future<?> resend = transactionTemplate.execute(status -> {
            setPassword(FIRST_PASSWORD, CODE);
            return startAndExpectWaiting(() -> passwordSetupCodeService.sendCode(EMAIL));
        });

        assertThatThrownBy(() -> resend.get(10, TimeUnit.SECONDS)).hasCauseInstanceOf(ConflictException.class);
        verify(emailService, never()).send(any(), contains("確認コード"), any());
    }

    /** 別のスレッドで始め、今のトランザクションが終わるのを待って止まることを確かめる。 */
    private Future<?> startAndExpectWaiting(Runnable operation) {
        Future<?> started = executor.submit(operation);
        assertThatThrownBy(() -> started.get(1, TimeUnit.SECONDS))
                .as("先の処理が終わるのを待つ").isInstanceOf(TimeoutException.class);
        return started;
    }

    private void setPassword(String password, String code) {
        passwordService.setInitialPassword(EMAIL, new SetInitialPasswordRequest(password, code));
    }
}
