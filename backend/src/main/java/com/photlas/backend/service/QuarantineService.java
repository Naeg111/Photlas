package com.photlas.backend.service;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.repository.PhotoRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Spec#54: S3隔離/復元サービス
 * 写真の隔離（quarantined/プレフィックスへの移動）と復元を管理する
 *
 * <p>Spec#162: 隔離は、先に写真を「隔離」の状態で DB に保存し、ファイルはあとから移す
 * （{@link UploadFileTaskService}）。ファイルを先に移すと、サムネイルがまだないときなどに途中で失敗し、
 * 元画像だけが移って DB が元に戻るため。</p>
 */
@Service
public class QuarantineService {

    private static final Logger logger = LoggerFactory.getLogger(QuarantineService.class);
    static final String QUARANTINED_PREFIX = "quarantined/";
    private static final String THUMBNAILS_PREFIX = "thumbnails/";

    private final S3Service s3Service;
    private final PhotoRepository photoRepository;
    private final RowLockService rowLockService;
    private final UploadFileTaskService uploadFileTaskService;

    public QuarantineService(S3Service s3Service, PhotoRepository photoRepository,
                             RowLockService rowLockService, UploadFileTaskService uploadFileTaskService) {
        this.s3Service = s3Service;
        this.photoRepository = photoRepository;
        this.rowLockService = rowLockService;
        this.uploadFileTaskService = uploadFileTaskService;
    }

    /**
     * 写真を隔離の状態にし、ファイルの移動を予約する。
     *
     * @param photo 隔離対象の写真（呼び出し元で行をロックしておくこと）
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void quarantinePhoto(Photo photo) {
        photo.setModerationStatus(CodeConstants.MODERATION_STATUS_QUARANTINED);
        photo.setPublishedByAi(false);
        photoRepository.save(photo);
        uploadFileTaskService.scheduleQuarantine(photo);
        logger.info("写真を隔離しました: photoId={}", photo.getPhotoId());
    }

    /**
     * 通報が集まった写真を隔離する。通報を数えているあいだに公開中でなくなっていれば、何もしない。
     *
     * @param photoId 写真 ID
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void quarantineReportedPhoto(Long photoId) {
        rowLockService.findAndLockPhoto(photoId)
                .filter(photo -> Integer.valueOf(CodeConstants.MODERATION_STATUS_PUBLISHED)
                        .equals(photo.getModerationStatus()))
                .ifPresent(this::quarantinePhoto);
    }

    /**
     * 隔離された写真のファイルを元の場所に戻し、DBのs3_object_keyを更新する。
     * Spec#162: まだ移していない写真では、これから移さないようにするだけで、ファイルは動かさない。
     *
     * @param photo 復元対象の写真（呼び出し元で行をロックしておくこと）
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void restorePhoto(Photo photo) {
        boolean wasScheduled = uploadFileTaskService.cancelForPhoto(photo.getPhotoId());
        boolean isMoved = isQuarantinedKey(photo.getS3ObjectKey());
        if (!isMoved && !wasScheduled) {
            return;
        }
        // S3 のファイルを動かしたあとに DB の確定だけが失敗していると、DB のキーとファイルの場所がずれている。
        // DB のキーだけで決めず、隔離の場所にファイルがあれば戻す
        String restoredKey = fromQuarantinedKey(photo.getS3ObjectKey());
        boolean isRestored = s3Service.moveIfExists(toQuarantinedKey(restoredKey), restoredKey);
        if (isMoved && !isRestored && !s3Service.existsInS3(restoredKey)) {
            throw new IllegalStateException("隔離した写真のファイルが見つかりません: photoId=" + photo.getPhotoId());
        }
        // サムネイルがまだできていないうちに移した写真では、隔離の場所にサムネイルがない
        String restoredThumbnailKey = toThumbnailKey(restoredKey);
        s3Service.moveIfExists(toQuarantinedKey(restoredThumbnailKey), restoredThumbnailKey);

        photo.setS3ObjectKey(restoredKey);
        photoRepository.save(photo);
        logger.info("写真を復元しました: photoId={}, s3Key={}", photo.getPhotoId(), restoredKey);
    }

    /**
     * S3キーがquarantined/プレフィックスで始まるかどうかを判定する
     *
     * @param s3Key S3オブジェクトキー
     * @return quarantined/プレフィックス付きの場合true
     */
    static boolean isQuarantinedKey(String s3Key) {
        return s3Key != null && s3Key.startsWith(QUARANTINED_PREFIX);
    }

    /**
     * S3キーにquarantined/プレフィックスを付与する
     *
     * @param s3Key 元のS3キー
     * @return quarantined/プレフィックス付きのS3キー
     */
    static String toQuarantinedKey(String s3Key) {
        if (s3Key == null || s3Key.startsWith(QUARANTINED_PREFIX)) {
            return s3Key;
        }
        return QUARANTINED_PREFIX + s3Key;
    }

    /**
     * S3キーからquarantined/プレフィックスを除去する
     *
     * @param s3Key quarantined/プレフィックス付きのS3キー
     * @return 元のS3キー
     */
    static String fromQuarantinedKey(String s3Key) {
        if (s3Key == null || !s3Key.startsWith(QUARANTINED_PREFIX)) {
            return s3Key;
        }
        return s3Key.substring(QUARANTINED_PREFIX.length());
    }

    /**
     * 元画像のS3キーからサムネイルのS3キーを導出する
     * 例: uploads/1/abc.jpg → thumbnails/uploads/1/abc.webp
     *
     * @param originalKey 元画像のS3キー
     * @return サムネイルのS3キー
     */
    static String toThumbnailKey(String originalKey) {
        if (originalKey == null) {
            return null;
        }
        int dotIndex = originalKey.lastIndexOf('.');
        String baseName = dotIndex > 0 ? originalKey.substring(0, dotIndex) : originalKey;
        return THUMBNAILS_PREFIX + baseName + ".webp";
    }
}
