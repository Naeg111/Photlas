package com.photlas.backend.service;

/** Spec#162: S3 のファイルを動かす予約が、すぐに実行してよい状態で入ったことを知らせるイベント。 */
public record UploadFileTaskDueEvent(Long taskId) {
}
