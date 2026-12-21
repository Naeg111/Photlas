package com.photlas.backend.service;

import com.photlas.backend.config.PhotoQuotaConfig;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.QuotaExceededException;
import org.springframework.stereotype.Service;

/**
 * Spec#162: プロフィール画像の変更（保存）と、そのアップロード URL の発行の、1人あたり直近24時間の上限を確かめるサービス。
 * アップロードするたびに審査の料金がかかるため、変更できないあいだは URL も発行しない。
 */
@Service
public class ProfileImageQuotaService {

    private final PhotoQuotaConfig limits;
    private final DailyQuotaService dailyQuotaService;

    public ProfileImageQuotaService(PhotoQuotaConfig limits, DailyQuotaService dailyQuotaService) {
        this.limits = limits;
        this.dailyQuotaService = dailyQuotaService;
    }

    /**
     * アップロード URL の発行を1回分数える。
     *
     * @param userId ユーザー ID
     * @throws QuotaExceededException 変更か URL の発行の上限に達している場合（数えない）。待ち時間は長いほうになる
     */
    public void consumeUploadUrl(Long userId) {
        if (findChangeWaitSeconds(userId) > 0 || !dailyQuotaService.tryConsume(
                DailyQuotaType.PROFILE_IMAGE_UPLOAD_URL, userId, limits.getProfileImageUploadUrlLimit())) {
            long waitSeconds = Math.max(findChangeWaitSeconds(userId), findUploadUrlWaitSeconds(userId));
            throw new QuotaExceededException(ErrorCodes.PROFILE_IMAGE_CHANGE_LIMITED, waitSeconds);
        }
    }

    /**
     * 画像を変更できるか確かめる（数えない）。
     *
     * @param userId ユーザー ID
     * @throws QuotaExceededException 変更の上限に達している場合
     */
    public void validateCanChange(Long userId) {
        long waitSeconds = findChangeWaitSeconds(userId);
        if (waitSeconds > 0) {
            throw new QuotaExceededException(ErrorCodes.PROFILE_IMAGE_CHANGE_LIMITED, waitSeconds);
        }
    }

    /** 変更を1回分数える。同時に2回変更できないよう、ユーザーの行をロックした中で、確かめてから呼ぶこと。 */
    public void recordChange(Long userId) {
        dailyQuotaService.tryConsume(DailyQuotaType.PROFILE_IMAGE_CHANGE, userId, limits.getProfileImageChangeLimit());
    }

    /** いちばん新しい変更を、数えなかったことにする（審査で既定の画像に戻したとき）。 */
    public void cancelLatestChange(Long userId) {
        dailyQuotaService.cancelLatest(DailyQuotaType.PROFILE_IMAGE_CHANGE, userId);
    }

    private long findChangeWaitSeconds(Long userId) {
        return findWaitSeconds(DailyQuotaType.PROFILE_IMAGE_CHANGE, userId, limits.getProfileImageChangeLimit());
    }

    private long findUploadUrlWaitSeconds(Long userId) {
        return findWaitSeconds(
                DailyQuotaType.PROFILE_IMAGE_UPLOAD_URL, userId, limits.getProfileImageUploadUrlLimit());
    }

    private long findWaitSeconds(DailyQuotaType type, Long userId, int limit) {
        QuotaUsage usage = dailyQuotaService.getUsage(type, userId);
        return usage.used() >= limit ? Math.max(1, usage.secondsUntilNextSlot()) : 0;
    }
}
