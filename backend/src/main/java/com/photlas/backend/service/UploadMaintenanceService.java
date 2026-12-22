package com.photlas.backend.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Spec#162: アップロードしたファイルと、その審査の結果の定期処理。
 * 当てはめられずに残った結果を当てはめ直し、予約したファイルの移動・削除を行う。
 */
@Service
public class UploadMaintenanceService {

    private static final Logger logger = LoggerFactory.getLogger(UploadMaintenanceService.class);

    /**
     * 失敗を知らせるログ。CloudWatch の警報（{@code cloudwatch_alarms.tf} の {@code upload_maintenance_failed}）が
     * この文を数えるため、変えるときは両方をそろえる。15分に3回以上で鳴るので、1回の実行につき1行だけ出す。
     */
    static final String FAILURE_LOG = "アップロードの定期処理に失敗しました";

    private final UploadResultService uploadResultService;
    private final UploadFileTaskService uploadFileTaskService;

    public UploadMaintenanceService(UploadResultService uploadResultService,
                                    UploadFileTaskService uploadFileTaskService) {
        this.uploadResultService = uploadResultService;
        this.uploadFileTaskService = uploadFileTaskService;
    }

    /**
     * 当てはめられずに残った結果と、予約したファイルの移動・削除を処理する。
     * 失敗が続いたときに15分で3回を必ず超えるよう、3分ごとに動かす。
     */
    @Scheduled(fixedRateString = "${upload-maintenance.interval}", initialDelayString = "${upload-maintenance.interval}")
    public void runMaintenance() {
        int failedCount = processAll(uploadResultService::findKeysAlreadySaved, uploadResultService::applyMissedResult)
                + processAll(uploadFileTaskService::findDueTaskIds, uploadFileTaskService::run);
        if (failedCount > 0) {
            logger.error("{}: failedCount={}", FAILURE_LOG, failedCount);
        }
    }

    /**
     * 投稿されないまま古くなった結果を消す。
     * 毎日午前3時半（日本時間）に実行する。
     */
    @Scheduled(cron = "0 30 3 * * *", zone = "Asia/Tokyo")
    public void deleteExpiredResults() {
        int deletedCount = uploadResultService.deleteExpired();
        logger.info("投稿されなかったファイルの結果を消しました: {}件", deletedCount);
    }

    /** 1件の失敗で残りを止めないよう、1件ずつ処理して、失敗した数を返す。 */
    private <T> int processAll(Supplier<List<T>> finder, Consumer<T> processor) {
        int failedCount = 0;
        try {
            for (T item : finder.get()) {
                failedCount += process(item, processor);
            }
        } catch (RuntimeException e) {
            logger.warn("定期処理の対象を調べられませんでした", e);
            failedCount++;
        }
        return failedCount;
    }

    private <T> int process(T item, Consumer<T> processor) {
        try {
            processor.accept(item);
            return 0;
        } catch (PessimisticLockingFailureException e) {
            // 承認や投稿など、ほかの処理が同じ行を使っている。次の回でやり直す
            logger.info("ほかの処理が使用中のため、次の回に回します: item={}", item);
            return 0;
        } catch (RuntimeException e) {
            logger.warn("定期処理の1件に失敗しました（次の回でやり直します）: item={}", item, e);
            return 1;
        }
    }
}
