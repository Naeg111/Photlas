package com.photlas.backend.service;

import com.photlas.backend.dto.SetInitialPasswordRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ConflictException;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Spec#163: 初回パスワード設定の、保存・取り消し・同時実行のテスト。
 * 本物のコミットとロックで確かめるため、テスト全体をトランザクションで包まない。
 */
@SpringBootTest
@ActiveProfiles("test")
class InitialPasswordTransactionTest {

    private static final String EMAIL = "initial-password-tx@example.com";
    private static final String FIRST_PASSWORD = "FirstPassword1";
    private static final String CODE = "123456";

    @Autowired
    private PasswordService passwordService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private TransactionTemplate transactionTemplate;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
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
            Future<?> started = executor.submit(() -> setPassword("SecondPassword1", CODE));
            assertThatThrownBy(() -> started.get(1, TimeUnit.SECONDS))
                    .as("先の設定が終わるのを待つ").isInstanceOf(TimeoutException.class);
            return started;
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

    private void setPassword(String password, String code) {
        passwordService.setInitialPassword(EMAIL, new SetInitialPasswordRequest(password, code));
    }
}
