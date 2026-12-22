package com.photlas.backend.controller;

import com.photlas.backend.config.InternalApiKeyVerifier;
import com.photlas.backend.dto.ErrorResponse;
import com.photlas.backend.dto.ModerationCallbackRequest;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.service.ModerationResult;
import com.photlas.backend.service.UploadResultService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.Map;

/**
 * Spec#54: Lambda→バックエンドのモデレーションコールバックコントローラー
 * APIキー認証で保護されたエンドポイント
 */
@RestController
@RequestMapping("/api/v1/internal/moderation")
public class ModerationCallbackController {

    private static final Logger logger = LoggerFactory.getLogger(ModerationCallbackController.class);
    private static final String KEY_MESSAGE = "message";

    private final PhotoRepository photoRepository;
    private final UploadResultService uploadResultService;
    private final InternalApiKeyVerifier internalApiKeyVerifier;

    public ModerationCallbackController(PhotoRepository photoRepository, UploadResultService uploadResultService,
                                        InternalApiKeyVerifier internalApiKeyVerifier) {
        this.photoRepository = photoRepository;
        this.uploadResultService = uploadResultService;
        this.internalApiKeyVerifier = internalApiKeyVerifier;
    }

    /**
     * AIスキャン結果のコールバック
     * Lambda関数からスキャン結果を受け取り、写真のステータスを更新する
     *
     * <p>Spec#162: 写真やプロフィール画像の保存より先に届いた結果は、取っておいて 200 を返す。
     * キーの形・状態の値が正しくないときと、キーのユーザーがいないときは 400 を返す。</p>
     *
     * @param apiKey APIキー
     * @param request スキャン結果
     * @return 処理結果
     */
    @PostMapping("/callback")
    public ResponseEntity<?> handleModerationCallback(
            @RequestHeader(InternalApiKeyVerifier.API_KEY_HEADER) String apiKey,
            @RequestBody ModerationCallbackRequest request
    ) {
        // APIキー検証
        if (!internalApiKeyVerifier.isValid(apiKey)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(ErrorResponse.withoutCode("無効なAPIキーです"));
        }
        uploadResultService.receiveModeration(request.s3ObjectKey(), ModerationResult.fromAi(
                request.status(), request.confidenceScore(), request.detectedLabels()));
        return ResponseEntity.ok(Map.of(KEY_MESSAGE, "審査の結果を受け取りました"));
    }

    /**
     * PENDING_REVIEW滞留チェック
     * 監視用Lambda関数から呼び出され、指定時間以上PENDING_REVIEWのまま滞留している投稿数を返す
     *
     * @param apiKey APIキー
     * @param thresholdMinutes 滞留閾値（分）
     * @return 滞留件数
     */
    @GetMapping("/stale-check")
    public ResponseEntity<?> checkStalePendingReviews(
            @RequestHeader(InternalApiKeyVerifier.API_KEY_HEADER) String apiKey,
            @RequestParam(value = "threshold_minutes", defaultValue = "5") int thresholdMinutes
    ) {
        if (!internalApiKeyVerifier.isValid(apiKey)) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(ErrorResponse.withoutCode("無効なAPIキーです"));
        }

        LocalDateTime threshold = LocalDateTime.now().minusMinutes(thresholdMinutes);
        long staleCount = photoRepository.countByModerationStatusAndCreatedAtBefore(
                CodeConstants.MODERATION_STATUS_PENDING_REVIEW, threshold
        );

        logger.info("PENDING_REVIEW滞留チェック: threshold={}分, staleCount={}", thresholdMinutes, staleCount);

        return ResponseEntity.ok(Map.of("stale_count", staleCount));
    }
}
