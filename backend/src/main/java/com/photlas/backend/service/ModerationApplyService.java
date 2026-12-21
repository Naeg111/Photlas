package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.ModerationDetail;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.ModerationDetailRepository;
import com.photlas.backend.repository.PhotoRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;

/**
 * Spec#162: 審査の結果を、写真とプロフィール画像に当てはめるサービス。
 * 結果を受け取ったとき・投稿や保存のとき・定期処理のどれからも同じ処理を使い、経路によって中身がずれないようにする。
 *
 * <p>呼び出し元で、ユーザー（と写真）の行をロックしておくこと。</p>
 */
@Service
@Transactional(propagation = Propagation.MANDATORY)
public class ModerationApplyService {

    private static final Logger logger = LoggerFactory.getLogger(ModerationApplyService.class);

    /**
     * AI の「公開」を AI の「隔離」で上書きする期限（投稿からの時間）。
     * 本物の結果は数分で届く。期限がないと、内部用の API の鍵が漏れたときに、過去の写真まで偽の「隔離」で隠せてしまう。
     */
    private static final Duration OVERWRITE_LIMIT = Duration.ofHours(1);

    private final PhotoRepository photoRepository;
    private final ModerationDetailRepository moderationDetailRepository;
    private final QuarantineService quarantineService;
    private final UploadFileTaskService uploadFileTaskService;
    private final ProfileImageQuotaService profileImageQuotaService;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    public ModerationApplyService(PhotoRepository photoRepository,
                                  ModerationDetailRepository moderationDetailRepository,
                                  QuarantineService quarantineService,
                                  UploadFileTaskService uploadFileTaskService,
                                  ProfileImageQuotaService profileImageQuotaService,
                                  ApplicationEventPublisher eventPublisher,
                                  Clock clock) {
        this.photoRepository = photoRepository;
        this.moderationDetailRepository = moderationDetailRepository;
        this.quarantineService = quarantineService;
        this.uploadFileTaskService = uploadFileTaskService;
        this.profileImageQuotaService = profileImageQuotaService;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    /**
     * 写真に審査の結果を当てはめる。
     *
     * <p>状態を変えるのは、審査中の写真と、AI が公開にしたばかりの写真への「隔離」だけ。隔離・管理者の判断・
     * 本人の削除のあとに遅れて届いた結果で、状態や記録を上書きしない。</p>
     *
     * @param photo  写真
     * @param result 審査の結果
     */
    public void applyToPhoto(Photo photo, ModerationResult result) {
        if (hasStatus(photo, CodeConstants.MODERATION_STATUS_PENDING_REVIEW) || canOverwrite(photo, result)) {
            changeStatus(photo, result);
        } else if (hasStatus(photo, CodeConstants.MODERATION_STATUS_REMOVED) && result.isQuarantined()) {
            // 削除した写真のファイルは180日残る。そのあいだ不適切な画像が見られないよう、ファイルだけを移す
            uploadFileTaskService.scheduleQuarantine(photo);
            logger.info("削除済みの写真に隔離の結果が届いたため、ファイルだけを移します: photoId={}", photo.getPhotoId());
        } else {
            logger.info("審査中でない写真に届いた結果のため、何も変えません: photoId={}, currentStatus={}, result={}",
                    photo.getPhotoId(), photo.getModerationStatus(), result.status());
        }
    }

    /**
     * 保存されているプロフィール画像に審査の結果を当てはめる。隔離なら既定の画像に戻す。
     *
     * @param user   ユーザー
     * @param result 審査の結果
     */
    public void applyToProfileImage(User user, ModerationResult result) {
        ModerationDetail detail = new ModerationDetail();
        detail.setTargetType(CodeConstants.TARGET_TYPE_PROFILE);
        detail.setTargetId(user.getId());
        saveDetail(detail, result);
        if (result.isQuarantined()) {
            user.setProfileImageS3Key(null);
            // 誤判定でもすぐ別の画像に変えられるよう、この保存は「24時間で1回」に数えない
            profileImageQuotaService.cancelLatestChange(user.getId());
        }
        logger.info("プロフィール画像に審査の結果を当てはめました: userId={}, status={}", user.getId(), result.status());
    }

    private boolean canOverwrite(Photo photo, ModerationResult result) {
        return result.isQuarantined()
                && hasStatus(photo, CodeConstants.MODERATION_STATUS_PUBLISHED)
                && photo.isPublishedByAi()
                && photo.getCreatedAt().plus(OVERWRITE_LIMIT).isAfter(LocalDateTime.now(clock));
    }

    private void changeStatus(Photo photo, ModerationResult result) {
        if (result.isQuarantined()) {
            quarantineService.quarantinePhoto(photo);
            eventPublisher.publishEvent(new PhotoQuarantinedEvent(photo.getUserId(), photo.getCreatedAt()));
        } else {
            photo.setModerationStatus(CodeConstants.MODERATION_STATUS_PUBLISHED);
            photo.setPublishedByAi(true);
            photoRepository.save(photo);
        }
        saveDetail(findOrCreatePhotoDetail(photo.getPhotoId()), result);
        logger.info("写真に審査の結果を当てはめました: photoId={}, status={}, confidence={}",
                photo.getPhotoId(), result.status(), result.confidenceScore());
    }

    /** 写真の記録は、写真ごとに1行だけにする。 */
    private ModerationDetail findOrCreatePhotoDetail(Long photoId) {
        return moderationDetailRepository
                .findByTargetTypeAndTargetId(CodeConstants.TARGET_TYPE_PHOTO, photoId)
                .orElseGet(() -> {
                    ModerationDetail detail = new ModerationDetail();
                    detail.setTargetType(CodeConstants.TARGET_TYPE_PHOTO);
                    detail.setTargetId(photoId);
                    return detail;
                });
    }

    private void saveDetail(ModerationDetail detail, ModerationResult result) {
        detail.setSource(CodeConstants.MODERATION_SOURCE_AI_SCAN);
        detail.setAiConfidenceScore(result.confidenceScore());
        detail.setDetectedLabels(result.detectedLabels());
        if (result.isQuarantined()) {
            detail.setQuarantinedAt(LocalDateTime.now(clock));
        }
        moderationDetailRepository.save(detail);
    }

    private static boolean hasStatus(Photo photo, int status) {
        return Integer.valueOf(status).equals(photo.getModerationStatus());
    }
}
