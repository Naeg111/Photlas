package com.photlas.backend.service;

import com.photlas.backend.entity.AccountSanction;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AccountSuspendedException;
import com.photlas.backend.repository.AccountSanctionRepository;
import com.photlas.backend.support.MutableClock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Spec#162 - 一時停止の期間を、差し替えた時計で判定するテスト */
class AccountSuspensionServiceTest {

    private MutableClock clock;
    private AccountSuspensionService service;
    private User user;

    @BeforeEach
    void setUp() {
        clock = new MutableClock(Instant.parse("2025-01-01T00:00:00Z"));
        AccountSanction sanction = new AccountSanction();
        sanction.setSanctionType(CodeConstants.SANCTION_TEMPORARY_SUSPENSION);
        sanction.setSuspendedUntil(LocalDateTime.now(clock).plusHours(1));
        AccountSanctionRepository repository = mock(AccountSanctionRepository.class);
        when(repository.findByUserIdOrderByCreatedAtDesc(any())).thenReturn(List.of(sanction));
        service = new AccountSuspensionService(repository, clock);
        user = new User();
        user.setRole(CodeConstants.ROLE_USER);
    }

    @Test
    @DisplayName("Spec#162 - 一時停止の期間中は断る")
    void testValidateNotSuspended_DuringSuspension_Throws() {
        clock.advance(Duration.ofMinutes(59));

        assertThatThrownBy(() -> service.validateNotSuspended(user)).isInstanceOf(AccountSuspendedException.class);
    }

    @Test
    @DisplayName("Spec#162 - 一時停止の期間が終わったら通す")
    void testValidateNotSuspended_AfterSuspension_Passes() {
        clock.advance(Duration.ofHours(1));

        assertThatCode(() -> service.validateNotSuspended(user)).doesNotThrowAnyException();
    }
}
