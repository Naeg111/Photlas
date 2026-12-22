package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.UploadFileTask;
import com.photlas.backend.entity.UploadResult;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.UploadFileTaskRepository;
import com.photlas.backend.repository.UploadResultRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Spec#162: アップロードしたファイルの処理の結果（審査の結果・プレビュー画像）を受け取るサービス。
 *
 * <p>Lambda は、ファイルが置かれるとすぐに結果を送ってくる。写真やプロフィール画像がまだ保存されていなければ
 * 結果を取っておき、保存のときに当てはめる。受け取りと保存がすれ違わないよう、どちらもユーザーの行をロックして行う。</p>
 *
 * <p>「隔離」の結果は、保存されていてもいなくても残し、同じファイルの投稿・設定を断り続ける。</p>
 */
@Service
public class UploadResultService {

    private static final Logger logger = LoggerFactory.getLogger(UploadResultService.class);

    /** 保存されないままの結果を取っておく期間。投稿されていない S3 のファイルも、そのころには自動で消えている。 */
    private static final Duration RETENTION = Duration.ofDays(2);

    /** 画像の data URL だけを通す。外部の URL を入れられると、写真を見た人のアクセスを外へ送らせられるため。 */
    private static final Pattern LQIP_FORMAT =
            Pattern.compile("data:image/[a-z0-9.+-]{1,20};base64,[A-Za-z0-9+/]+={0,2}");

    private final UploadResultRepository uploadResultRepository;
    private final UploadFileTaskRepository uploadFileTaskRepository;
    private final PhotoRepository photoRepository;
    private final RowLockService rowLockService;
    private final ModerationApplyService moderationApplyService;
    private final UploadFileTaskService uploadFileTaskService;
    private final S3Service s3Service;
    private final Clock clock;

    public UploadResultService(UploadResultRepository uploadResultRepository,
                               UploadFileTaskRepository uploadFileTaskRepository,
                               PhotoRepository photoRepository,
                               RowLockService rowLockService,
                               ModerationApplyService moderationApplyService,
                               UploadFileTaskService uploadFileTaskService,
                               S3Service s3Service,
                               Clock clock) {
        this.uploadResultRepository = uploadResultRepository;
        this.uploadFileTaskRepository = uploadFileTaskRepository;
        this.photoRepository = photoRepository;
        this.rowLockService = rowLockService;
        this.moderationApplyService = moderationApplyService;
        this.uploadFileTaskService = uploadFileTaskService;
        this.s3Service = s3Service;
        this.clock = clock;
    }

    /**
     * 審査の結果を受け取る。
     *
     * @param s3ObjectKey 審査したファイルのキー
     * @param result      審査の結果
     * @throws IllegalArgumentException キーの形が不正か、キーのユーザーがいない場合
     */
    @Transactional
    public void receiveModeration(String s3ObjectKey, ModerationResult result) {
        UploadKey key = UploadKey.parse(s3ObjectKey);
        User owner = lockOwner(key);
        if (key.isPhoto()) {
            rowLockService.findAndLockPhotoByKeys(key.possibleKeys()).ifPresentOrElse(
                    photo -> moderationApplyService.applyToPhoto(photo, result),
                    () -> store(findOrCreate(key.value(), owner.getId()), result));
            return;
        }
        boolean isCurrentImage = key.value().equals(owner.getProfileImageS3Key());
        if (isCurrentImage) {
            moderationApplyService.applyToProfileImage(owner, result);
        }
        // 保存済みの画像でも「隔離」は残す。既定の画像に戻したあと、同じキーを設定し直されるのを防ぐため
        if (!isCurrentImage || result.isQuarantined()) {
            store(findOrCreate(key.value(), owner.getId()), result);
        }
    }

    /**
     * プレビュー画像（LQIP）を受け取る。
     *
     * @param s3ObjectKey 元の画像のキー（投稿写真だけ）
     * @param lqipDataUrl プレビュー画像の data URL
     * @throws IllegalArgumentException キーか data URL の形が不正か、キーのユーザーがいない場合
     */
    @Transactional
    public void receiveLqip(String s3ObjectKey, String lqipDataUrl) {
        UploadKey key = UploadKey.parse(s3ObjectKey);
        if (!key.isPhoto() || !LQIP_FORMAT.matcher(lqipDataUrl).matches()) {
            throw new IllegalArgumentException("プレビュー画像を受け付けられません");
        }
        User owner = lockOwner(key);
        rowLockService.findAndLockPhotoByKeys(key.possibleKeys()).ifPresentOrElse(
                photo -> photo.setLqipDataUrl(lqipDataUrl),
                () -> findOrCreate(key.value(), owner.getId()).setLqipDataUrl(lqipDataUrl));
    }

    /**
     * アップロードしたファイルが、保存する前に隔離されているかを返す。
     *
     * <p>投稿では、ロックの前と中の2回確かめる。エンティティを読むと、1回目の値が使い回され、
     * そのあいだに届いた「隔離」を見落とすため、毎回 DB に問い合わせる。</p>
     *
     * @param s3ObjectKey ファイルのキー
     */
    @Transactional(readOnly = true)
    public boolean isQuarantined(String s3ObjectKey) {
        return uploadResultRepository.existsByS3ObjectKeyAndModerationStatus(
                s3ObjectKey, CodeConstants.MODERATION_STATUS_QUARANTINED);
    }

    /** 投稿した写真に、先に届いていた結果を当てはめる。呼び出し元で、ユーザーの行をロックしておくこと。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void applyToPostedPhoto(Photo photo) {
        uploadResultRepository.findById(photo.getS3ObjectKey()).ifPresent(stored -> applyToPhoto(photo, stored));
    }

    /** 保存したプロフィール画像に、先に届いていた結果を当てはめる。呼び出し元で、ユーザーの行をロックしておくこと。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void applyToSavedProfileImage(User user) {
        uploadResultRepository.findById(user.getProfileImageS3Key()).ifPresent(stored -> {
            moderationApplyService.applyToProfileImage(user, ModerationResult.from(stored));
            if (!stored.isQuarantined()) {
                uploadResultRepository.delete(stored);
            }
        });
    }

    /**
     * 通報が集まったプロフィール画像を外す。ファイルは隔離の場所へ移し、同じ画像を設定し直せないようにする。
     * 本人がアップロードしたプロフィール画像でなければ、外すだけでファイルは動かさない。
     *
     * @param userId 通報されたユーザーの ID
     * @return 外したら true。画像を設定していなければ false
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean quarantineReportedProfileImage(Long userId) {
        User user = rowLockService.lockUser(userId);
        String key = user.getProfileImageS3Key();
        if (key == null) {
            return false;
        }
        user.setProfileImageS3Key(null);
        if (UploadKey.isOwnProfileImage(key, userId)) {
            store(findOrCreate(key, userId), ModerationResult.quarantinedByReport());
        }
        return true;
    }

    /** 保存が済んでいるのに当てはめられていない結果のキーを返す（ふつうは空。定期処理の保険）。 */
    @Transactional(readOnly = true)
    public List<String> findKeysAlreadySaved() {
        return uploadResultRepository.findKeysAlreadySaved();
    }

    /**
     * 保存が済んでいるのに残っている結果を、あらためて当てはめる。
     *
     * @param s3ObjectKey ファイルのキー
     */
    @Transactional
    public void applyMissedResult(String s3ObjectKey) {
        UploadKey key = UploadKey.parse(s3ObjectKey);
        User owner = lockOwner(key);
        if (key.isPhoto()) {
            rowLockService.findAndLockPhotoByKeys(key.possibleKeys()).ifPresent(photo ->
                    uploadResultRepository.findById(s3ObjectKey).ifPresent(stored -> applyToPhoto(photo, stored)));
        } else if (s3ObjectKey.equals(owner.getProfileImageS3Key())) {
            applyToSavedProfileImage(owner);
        }
    }

    /** 保存されないまま2日たった結果を消す。「隔離」は消さない。 */
    @Transactional
    public int deleteExpired() {
        return uploadResultRepository.deleteExpired(
                LocalDateTime.now(clock).minus(RETENTION), CodeConstants.MODERATION_STATUS_QUARANTINED);
    }

    /**
     * ユーザーの物理削除のときに、取っておいた結果（隔離の記録も含む）と、S3 に残るファイルを消す。
     * S3 の削除に失敗しても、ユーザーの削除は止めない。
     *
     * @param userId 削除するユーザーの ID
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteAllForUser(Long userId) {
        List<UploadResult> results = uploadResultRepository.findByUserId(userId);
        List<UploadFileTask> tasks = uploadFileTaskRepository.findByUserId(userId);
        Set<String> keys = Stream.concat(
                results.stream().filter(UploadResult::isQuarantined).map(UploadResult::getS3ObjectKey),
                tasks.stream().map(UploadFileTask::getS3ObjectKey)).collect(Collectors.toSet());
        keys.forEach(this::deleteFiles);
        uploadResultRepository.deleteAll(results);
        uploadFileTaskRepository.deleteAll(tasks);
        uploadResultRepository.flush();
    }

    /** まだ移していないことも、移し終えていることもあるため、両方の場所から消す。 */
    private void deleteFiles(String s3ObjectKey) {
        Stream<String> keys = s3ObjectKey.startsWith(UploadKey.PHOTO_FOLDER + "/")
                ? Stream.of(s3ObjectKey, QuarantineService.toThumbnailKey(s3ObjectKey))
                : Stream.of(s3ObjectKey);
        keys.flatMap(key -> Stream.of(key, QuarantineService.toQuarantinedKey(key))).forEach(key -> {
            try {
                s3Service.deleteS3Object(key);
            } catch (RuntimeException e) {
                logger.error("S3 のファイルの削除に失敗しました: s3Key={}", key, e);
            }
        });
    }

    private User lockOwner(UploadKey key) {
        return rowLockService.findAndLockUser(key.userId())
                .orElseThrow(() -> new IllegalArgumentException("キーのユーザーがいません"));
    }

    private void applyToPhoto(Photo photo, UploadResult stored) {
        if (stored.getLqipDataUrl() != null) {
            photo.setLqipDataUrl(stored.getLqipDataUrl());
            photoRepository.save(photo);
        }
        if (stored.getModerationStatus() != null) {
            moderationApplyService.applyToPhoto(photo, ModerationResult.from(stored));
        }
        uploadResultRepository.delete(stored);
    }

    /** 結果を取っておく。不適切な画像が公開される側に倒れないよう、「隔離」は「公開」で上書きしない。 */
    private void store(UploadResult stored, ModerationResult result) {
        if (stored.isQuarantined()) {
            return;
        }
        stored.setModerationStatus(result.status());
        stored.setAiConfidenceScore(result.confidenceScore());
        stored.setDetectedLabels(result.detectedLabels());
        if (result.isQuarantined()) {
            uploadFileTaskService.schedule(new UploadFileTask(CodeConstants.UPLOAD_FILE_TASK_QUARANTINE,
                    stored.getS3ObjectKey(), stored.getUserId(), LocalDateTime.now(clock)));
        }
        logger.info("審査の結果を取っておきました: s3Key={}, status={}", stored.getS3ObjectKey(), result.status());
    }

    private UploadResult findOrCreate(String s3ObjectKey, Long userId) {
        Optional<UploadResult> stored = uploadResultRepository.findById(s3ObjectKey);
        return stored.orElseGet(() -> uploadResultRepository.save(
                new UploadResult(s3ObjectKey, userId, LocalDateTime.now(clock))));
    }
}
