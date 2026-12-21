package com.photlas.backend.service;

import com.photlas.backend.exception.ErrorCodes;

/** Spec#162: 直近24時間の回数を、メモリで数える操作の種類。 */
public enum DailyQuotaType {
    /** AI 解析（Rekognition の料金がかかる） */
    ANALYZE(ErrorCodes.ANALYZE_QUOTA_EXCEEDED),
    /** 写真のアップロード URL の発行（アップロードのたびに、審査の Lambda の料金がかかる） */
    UPLOAD_URL(ErrorCodes.UPLOAD_URL_QUOTA_EXCEEDED);

    private final String exceededErrorCode;

    DailyQuotaType(String exceededErrorCode) {
        this.exceededErrorCode = exceededErrorCode;
    }

    /** 上限に達したときに返すエラーコード */
    public String getExceededErrorCode() {
        return exceededErrorCode;
    }
}
