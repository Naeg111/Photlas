package com.photlas.backend.service;

import com.photlas.backend.entity.AccountSanction;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AccountSuspendedException;
import com.photlas.backend.repository.AccountSanctionRepository;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.LocalDateTime;

/**
 * Spec#54: アカウントの停止を確かめるサービス。
 *
 * <p>Spec#162: 停止中のアカウントに解析やアップロードの料金を使わせないよう、投稿だけでなく、
 * AI 解析・アップロード URL の発行・残り枚数 API でも確かめる。</p>
 */
@Service
public class AccountSuspensionService {

    private final AccountSanctionRepository accountSanctionRepository;
    private final Clock clock;

    public AccountSuspensionService(AccountSanctionRepository accountSanctionRepository, Clock clock) {
        this.accountSanctionRepository = accountSanctionRepository;
        this.clock = clock;
    }

    /**
     * アカウントが停止されていないか確かめる。
     *
     * @param user ユーザー
     * @throws AccountSuspendedException 永久停止、または一時停止の期間中の場合
     */
    public void validateNotSuspended(User user) {
        if (Integer.valueOf(CodeConstants.ROLE_SUSPENDED).equals(user.getRole())) {
            throw new AccountSuspendedException("アカウントが停止されています");
        }
        for (AccountSanction sanction : accountSanctionRepository.findByUserIdOrderByCreatedAtDesc(user.getId())) {
            if (isTemporarilySuspended(sanction)) {
                throw new AccountSuspendedException(
                        "投稿機能が一時停止中です（" + sanction.getSuspendedUntil().toLocalDate() + " まで）");
            }
        }
    }

    private boolean isTemporarilySuspended(AccountSanction sanction) {
        return Integer.valueOf(CodeConstants.SANCTION_TEMPORARY_SUSPENSION).equals(sanction.getSanctionType())
                && sanction.getSuspendedUntil() != null
                && sanction.getSuspendedUntil().isAfter(LocalDateTime.now(clock));
    }
}
