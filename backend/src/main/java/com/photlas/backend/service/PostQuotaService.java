package com.photlas.backend.service;

import com.photlas.backend.config.PhotoQuotaConfig;
import com.photlas.backend.dto.PostQuotaResponse;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.QuotaExceededException;
import com.photlas.backend.exception.UserNotFoundException;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.PhotoRepository.RecentPosts;
import com.photlas.backend.repository.UserRepository;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.stream.LongStream;

/**
 * Spec#162: 投稿・AI 解析・アップロード URL の発行の、1人あたり直近24時間の上限を確かめるサービス。
 *
 * <p>投稿した枚数は {@code photos} の行で数える（削除しても行は残るので、消して投稿し直しても枠は戻らない）。
 * 解析と URL の発行は行が残らないため、{@link DailyQuotaService} で数える。
 * 管理者も同じ上限の対象にする。</p>
 */
@Service
public class PostQuotaService {

    private final PhotoQuotaConfig limits;
    private final DailyQuotaService dailyQuotaService;
    private final AccountSuspensionService accountSuspensionService;
    private final PhotoRepository photoRepository;
    private final UserRepository userRepository;
    private final Clock clock;

    public PostQuotaService(
            PhotoQuotaConfig limits,
            DailyQuotaService dailyQuotaService,
            AccountSuspensionService accountSuspensionService,
            PhotoRepository photoRepository,
            UserRepository userRepository,
            Clock clock) {
        this.limits = limits;
        this.dailyQuotaService = dailyQuotaService;
        this.accountSuspensionService = accountSuspensionService;
        this.photoRepository = photoRepository;
        this.userRepository = userRepository;
        this.clock = clock;
    }

    /**
     * 残りの枚数を返す。
     *
     * @param email ログイン中のユーザーのメールアドレス
     * @throws com.photlas.backend.exception.AccountSuspendedException 停止中の場合
     */
    public PostQuotaResponse getPostQuota(String email) {
        User user = findActiveUser(email);
        QuotaUsage posts = countRecentPosts(user.getId());
        QuotaUsage analyzes = dailyQuotaService.getUsage(DailyQuotaType.ANALYZE, user.getId());
        QuotaUsage uploadUrls = dailyQuotaService.getUsage(DailyQuotaType.UPLOAD_URL, user.getId());
        return new PostQuotaResponse(
                limits.getPostLimit(), posts.used(), calculateRemaining(limits.getPostLimit(), posts),
                limits.getAnalyzeLimit(), analyzes.used(), calculateRemaining(limits.getAnalyzeLimit(), analyzes),
                limits.getUploadUrlLimit(), uploadUrls.used(),
                calculateRemaining(limits.getUploadUrlLimit(), uploadUrls),
                findLongestWaitSeconds(posts, analyzes, uploadUrls));
    }

    /**
     * AI 解析を1回分数える。画像が読めないなどで後から失敗しても、数えたままにする
     * （失敗する呼び出しで料金を使わせる抜け道を作らないため）。
     *
     * @param email ログイン中のユーザーのメールアドレス
     * @throws com.photlas.backend.exception.AccountSuspendedException 停止中の場合（数えない）
     * @throws QuotaExceededException 上限に達している場合（数えない）
     */
    public void consumeAnalyze(String email) {
        User user = findActiveUser(email);
        consume(DailyQuotaType.ANALYZE, user.getId());
    }

    /**
     * アップロード URL の発行を1回分数える。
     * アップロードしてから断られないよう、投稿の枠が残っているかも先に確かめる。
     *
     * @param user ログイン中のユーザー
     * @throws com.photlas.backend.exception.AccountSuspendedException 停止中の場合（数えない）
     * @throws QuotaExceededException 投稿か URL の発行の上限に達している場合（数えない）
     */
    public void consumeUploadUrl(User user) {
        accountSuspensionService.validateNotSuspended(user);
        validateCanPost(user.getId());
        consume(DailyQuotaType.UPLOAD_URL, user.getId());
    }

    /**
     * 投稿の枠が残っているか確かめる。投稿するときは、同時の投稿で上限を超えないよう、
     * ユーザーの行をロックしてから呼ぶこと。
     *
     * @param userId ユーザー ID
     * @throws QuotaExceededException 投稿の上限に達している場合
     */
    public void validateCanPost(Long userId) {
        QuotaUsage posts = countRecentPosts(userId);
        if (posts.used() >= limits.getPostLimit()) {
            throw new QuotaExceededException(ErrorCodes.POST_QUOTA_EXCEEDED, posts.secondsUntilNextSlot());
        }
    }

    private void consume(DailyQuotaType type, Long userId) {
        if (!dailyQuotaService.tryConsume(type, userId, findLimit(type))) {
            throw new QuotaExceededException(type.getExceededErrorCode(),
                    dailyQuotaService.getUsage(type, userId).secondsUntilNextSlot());
        }
    }

    private int findLimit(DailyQuotaType type) {
        return switch (type) {
            case ANALYZE -> limits.getAnalyzeLimit();
            case UPLOAD_URL -> limits.getUploadUrlLimit();
            case PROFILE_IMAGE_CHANGE -> limits.getProfileImageChangeLimit();
            case PROFILE_IMAGE_UPLOAD_URL -> limits.getProfileImageUploadUrlLimit();
            // Spec#163: PasswordSetupCodeService が自分で数えるため、ここには来ない
            case PASSWORD_SETUP_CODE -> throw new IllegalArgumentException("投稿の上限ではありません: " + type);
        };
    }

    private User findActiveUser(String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException("ユーザーが見つかりません"));
        accountSuspensionService.validateNotSuspended(user);
        return user;
    }

    private QuotaUsage countRecentPosts(Long userId) {
        LocalDateTime now = LocalDateTime.now(clock);
        RecentPosts posts = photoRepository.countPostsSince(userId, now.minus(QuotaUsage.WINDOW));
        if (posts.getPostCount() == 0) {
            return QuotaUsage.NONE;
        }
        return QuotaUsage.of(Math.toIntExact(posts.getPostCount()),
                Duration.between(posts.getOldestCreatedAt(), now));
    }

    private static int calculateRemaining(int limit, QuotaUsage usage) {
        return Math.max(0, limit - usage.used());
    }

    private Long findLongestWaitSeconds(QuotaUsage posts, QuotaUsage analyzes, QuotaUsage uploadUrls) {
        long longest = LongStream.of(
                findWaitSeconds(limits.getPostLimit(), posts),
                findWaitSeconds(limits.getAnalyzeLimit(), analyzes),
                findWaitSeconds(limits.getUploadUrlLimit(), uploadUrls)).max().orElse(0);
        return longest == 0 ? null : longest;
    }

    private static long findWaitSeconds(int limit, QuotaUsage usage) {
        return usage.used() >= limit ? usage.secondsUntilNextSlot() : 0;
    }
}
