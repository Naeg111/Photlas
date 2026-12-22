package com.photlas.backend.service;

import com.photlas.backend.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Spec#162: 審査の結果を DB に保存したあとで行う処理。
 * どれも DB の確定のあとに動かす。確定の前に行うと、保存が取り消されたときに、
 * ファイルだけが移ったり、届くはずのないメールが届いたりするため。
 */
@Component
public class UploadEventListener {

    private static final Logger logger = LoggerFactory.getLogger(UploadEventListener.class);

    private final UploadFileTaskService uploadFileTaskService;
    private final ModerationNotificationService notificationService;
    private final UserRepository userRepository;

    public UploadEventListener(UploadFileTaskService uploadFileTaskService,
                               ModerationNotificationService notificationService,
                               UserRepository userRepository) {
        this.uploadFileTaskService = uploadFileTaskService;
        this.notificationService = notificationService;
        this.userRepository = userRepository;
    }

    /**
     * 予約したファイルの移動・削除を行う。S3 との通信を待たせないよう別のスレッドで動かす。
     * 失敗しても予約は残るので、定期処理がやり直す。
     */
    @Async
    @TransactionalEventListener
    public void handleFileTaskDue(UploadFileTaskDueEvent event) {
        try {
            uploadFileTaskService.run(event.taskId());
        } catch (RuntimeException e) {
            logger.warn("ファイルの移動・削除に失敗しました（定期処理でやり直します）: taskId={}", event.taskId(), e);
        }
    }

    /** 写真が隔離されたことを、投稿者にメールで知らせる。 */
    @TransactionalEventListener
    public void handlePhotoQuarantined(PhotoQuarantinedEvent event) {
        userRepository.findById(event.userId()).ifPresent(user ->
                notificationService.sendQuarantineNotification(
                        user.getEmail(), user.getUsername(), event.createdAt(), user.getLanguage()));
    }
}
