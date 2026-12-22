package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ConflictException;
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

import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Spec#163: 初回パスワード設定の同時実行のテスト。
 * 本物のコミットとロックで確かめるため、テスト全体をトランザクションで包まない。
 */
@SpringBootTest
@ActiveProfiles("test")
class InitialPasswordConcurrencyTest {

    private static final String EMAIL = "initial-password-tx@example.com";
    private static final String FIRST_PASSWORD = "FirstPassword1";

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
            passwordService.setInitialPassword(EMAIL, FIRST_PASSWORD);
            Future<?> started = executor.submit(
                    () -> passwordService.setInitialPassword(EMAIL, "SecondPassword1"));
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
}
