package com.photlas.backend.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Spec#162: 1人あたり直近24時間の上限の値（{@code application-*.properties} の {@code photo-quota.*}）。
 */
@Component
public class PhotoQuotaConfig {

    private final int postLimit;
    private final int analyzeLimit;
    private final int uploadUrlLimit;

    public PhotoQuotaConfig(
            @Value("${photo-quota.posts-per-24h}") int postLimit,
            @Value("${photo-quota.analyzes-per-24h}") int analyzeLimit,
            @Value("${photo-quota.upload-urls-per-24h}") int uploadUrlLimit) {
        this.postLimit = postLimit;
        this.analyzeLimit = analyzeLimit;
        this.uploadUrlLimit = uploadUrlLimit;
    }

    /** 投稿できる枚数 */
    public int getPostLimit() {
        return postLimit;
    }

    /** AI 解析の回数 */
    public int getAnalyzeLimit() {
        return analyzeLimit;
    }

    /** 写真のアップロード URL の発行の回数 */
    public int getUploadUrlLimit() {
        return uploadUrlLimit;
    }
}
