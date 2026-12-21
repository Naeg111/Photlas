package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.UploadFileTask;
import com.photlas.backend.repository.UploadFileTaskRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

/**
 * Spec#162: アップロードしたファイルを、あとから S3 で動かす（隔離の場所へ移す・消す）サービス。
 *
 * <p>ファイルを移す・消すと、元の場所に「削除の印」が付き、同じアップロード URL でまた上げ直せるようになる
 * （上げ直すたびに審査の料金がかかる）。そのため、URL の期限が切れてから動かす。
 * 予約は DB に持ち、再起動しても続きから動く。</p>
 */
@Service
public class UploadFileTaskService {

    private static final Logger logger = LoggerFactory.getLogger(UploadFileTaskService.class);

    /** ファイルを置いてから動かすまで待つ時間（アップロード URL の期限） */
    private static final Duration UPLOAD_URL_LIFETIME = Duration.ofMinutes(S3Service.PRESIGNED_URL_EXPIRATION_MINUTES);

    /** ファイルを置いてから、サムネイルができるのを待つ時間。区切らないと、確かめる数が増え続ける。 */
    private static final Duration THUMBNAIL_WAIT = Duration.ofDays(1);

    private final UploadFileTaskRepository taskRepository;
    private final RowLockService rowLockService;
    private final S3Service s3Service;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    public UploadFileTaskService(UploadFileTaskRepository taskRepository, RowLockService rowLockService,
                                 S3Service s3Service, ApplicationEventPublisher eventPublisher, Clock clock) {
        this.taskRepository = taskRepository;
        this.rowLockService = rowLockService;
        this.s3Service = s3Service;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    /**
     * 写真のファイルを隔離の場所へ移す予約を入れる。すでに移してあれば何もしない。
     * 置いた時刻の代わりに、それより後の投稿の時刻を使う（待つ時間が長くなる側に倒れる）。
     *
     * @param photo 写真（呼び出し元で行をロックしておくこと）
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void scheduleQuarantine(Photo photo) {
        if (QuarantineService.isQuarantinedKey(photo.getS3ObjectKey())) {
            return;
        }
        UploadFileTask task = new UploadFileTask(CodeConstants.UPLOAD_FILE_TASK_QUARANTINE,
                photo.getS3ObjectKey(), photo.getUserId(), photo.getCreatedAt());
        task.setPhotoId(photo.getPhotoId());
        schedule(task);
    }

    /**
     * 予約を入れる。同じファイルに「消す」と「隔離」の両方が入るときは、証拠を残すため隔離を優先する。
     *
     * @param task 予約
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void schedule(UploadFileTask task) {
        cancelDelete(task.getS3ObjectKey());
        UploadFileTask existing = taskRepository.findByS3ObjectKey(task.getS3ObjectKey()).orElse(null);
        if (existing != null) {
            // 投稿の前に入った予約なら、移したあとで写真のキーも書き換えるよう、写真とつなぐ
            if (existing.getPhotoId() == null) {
                existing.setPhotoId(task.getPhotoId());
            }
            return;
        }
        UploadFileTask saved = taskRepository.save(task);
        if (!saved.getUploadedAt().isAfter(findMovableThreshold())) {
            eventPublisher.publishEvent(new UploadFileTaskDueEvent(saved.getId()));
        }
    }

    /** ファイルを消す予約を取り消す（消した画像が、消える前にもう一度設定されたとき）。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void cancelDelete(String s3ObjectKey) {
        taskRepository.deleteByKeyAndType(s3ObjectKey, CodeConstants.UPLOAD_FILE_TASK_DELETE);
    }

    /**
     * 写真のファイルを移す予約を取り消す（管理者が承認したとき）。
     *
     * @return 予約があれば true
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean cancelForPhoto(Long photoId) {
        return taskRepository.deleteByPhotoId(photoId) > 0;
    }

    /** 実行してよい時刻になった予約の ID を返す。 */
    @Transactional(readOnly = true)
    public List<Long> findDueTaskIds() {
        return taskRepository.findDueTaskIds(findMovableThreshold());
    }

    /**
     * 予約を実行する。ほかの処理が同じ予約を実行していれば、何もしない。
     *
     * <p>写真のファイルを移すあいだは写真の行をロックし、管理者の承認と重ならないようにする。
     * 承認と待ち合って止まらないよう、写真 → 予約の順にロックする。</p>
     *
     * @param taskId 予約の ID
     */
    @Transactional
    public void run(Long taskId) {
        Photo photo = taskRepository.findPhotoIdByTaskId(taskId)
                .flatMap(rowLockService::findAndLockPhoto)
                .orElse(null);
        taskRepository.findByIdSkipLocked(taskId).ifPresent(task -> {
            if (execute(task, photo)) {
                taskRepository.delete(task);
            }
        });
    }

    /** 予約を実行する。終わったら true、続きが残っていれば false を返す。 */
    private boolean execute(UploadFileTask task, Photo photo) {
        if (task.getTaskType() == CodeConstants.UPLOAD_FILE_TASK_DELETE) {
            s3Service.deleteS3Object(task.getS3ObjectKey());
            return true;
        }
        if (photo != null
                && Integer.valueOf(CodeConstants.MODERATION_STATUS_PUBLISHED).equals(photo.getModerationStatus())) {
            // 移す前に管理者が承認した
            return true;
        }
        if (!task.isOriginalMoved() && !moveOriginal(task, photo)) {
            logger.warn("隔離するファイルが見つからないため終わりにします: s3Key={}", task.getS3ObjectKey());
            return true;
        }
        return isThumbnailDone(task);
    }

    private boolean moveOriginal(UploadFileTask task, Photo photo) {
        String originalKey = task.getS3ObjectKey();
        if (!moveToQuarantine(originalKey)) {
            return false;
        }
        task.setOriginalMoved(true);
        if (photo != null) {
            photo.setS3ObjectKey(QuarantineService.toQuarantinedKey(originalKey));
        }
        logger.info("隔離したファイルを移しました: s3Key={}, photoId={}", originalKey, task.getPhotoId());
        return true;
    }

    private boolean isThumbnailDone(UploadFileTask task) {
        // プロフィール画像にはサムネイルがない
        if (!task.getS3ObjectKey().startsWith(UploadKey.PHOTO_FOLDER + "/")) {
            return true;
        }
        return moveToQuarantine(QuarantineService.toThumbnailKey(task.getS3ObjectKey()))
                || !task.getUploadedAt().plus(THUMBNAIL_WAIT).isAfter(LocalDateTime.now(clock));
    }

    /**
     * ファイルを隔離の場所へ移す。前の回で移したあとに DB の確定だけが失敗していることもあるため、
     * 移す先にすでにあれば移し終えたものとして扱う。
     */
    private boolean moveToQuarantine(String s3ObjectKey) {
        String quarantinedKey = QuarantineService.toQuarantinedKey(s3ObjectKey);
        return s3Service.moveIfExists(s3ObjectKey, quarantinedKey) || s3Service.existsInS3(quarantinedKey);
    }

    private LocalDateTime findMovableThreshold() {
        return LocalDateTime.now(clock).minus(UPLOAD_URL_LIFETIME);
    }
}
