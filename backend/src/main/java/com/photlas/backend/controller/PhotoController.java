package com.photlas.backend.controller;

import com.photlas.backend.dto.CreatePhotoRequest;
import com.photlas.backend.dto.PhotoBatchRequest;
import com.photlas.backend.dto.PhotoDetailResponse;
import com.photlas.backend.dto.PhotoResponse;
import com.photlas.backend.dto.PhotoStatusResponse;
import com.photlas.backend.dto.UpdatePhotoRequest;
import com.photlas.backend.dto.UploadUrlRequest;
import com.photlas.backend.dto.UploadUrlResponse;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.exception.UserNotFoundException;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.PhotoService;
import com.photlas.backend.service.PostQuotaService;
import com.photlas.backend.service.S3Service;
import com.photlas.backend.service.UploadKey;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Objects;

@RestController
@RequestMapping("/api/v1/photos")
public class PhotoController {

    private static final List<String> ALLOWED_IMAGE_EXTENSIONS = List.of("jpg", "jpeg", "png", "webp", "heic");

    /** Spec#162: 審査の状態を一度に確かめられる写真の数（1回の投稿で扱える枚数に合わせる） */
    private static final int MAX_STATUS_COUNT = 20;

    private final PhotoService photoService;
    private final S3Service s3Service;
    private final UserRepository userRepository;
    private final PostQuotaService postQuotaService;

    public PhotoController(PhotoService photoService, S3Service s3Service, UserRepository userRepository,
                           PostQuotaService postQuotaService) {
        this.photoService = photoService;
        this.s3Service = s3Service;
        this.userRepository = userRepository;
        this.postQuotaService = postQuotaService;
    }

    /**
     * 写真を投稿する
     *
     * @param request リクエストボディ
     * @param authentication 認証情報
     * @return 作成された写真の詳細情報
     */
    @PostMapping
    public ResponseEntity<PhotoResponse> createPhoto(
            @Valid @RequestBody CreatePhotoRequest request,
            Authentication authentication
    ) {
        String email = authentication.getName();
        PhotoResponse response = photoService.createPhoto(request, email);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    /**
     * 写真詳細を取得する
     *
     * @param photoId 写真ID
     * @param authentication 認証情報（未認証の場合はnull）
     * @return 写真の詳細情報
     */
    @GetMapping("/{photoId:\\d+}")
    public ResponseEntity<PhotoDetailResponse> getPhotoDetail(
            @PathVariable Long photoId,
            Authentication authentication
    ) {
        String email = authentication != null ? authentication.getName() : null;
        PhotoDetailResponse response = photoService.getPhotoDetail(photoId, email);
        return ResponseEntity.ok(response);
    }

    /**
     * Spec#122: 写真詳細をバッチ取得する。
     *
     * 写真詳細ダイアログの prefetch を 1 リクエストに集約するための専用エンドポイント。
     * 認可されていない photoId は silent skip し、認可された写真だけ配列で返す。
     *
     * @param request photoIds（1〜MAX_BATCH_SIZE 件）
     * @param authentication 認証情報（未認証の場合は null）
     * @return 認可された写真詳細のリスト（順序は保証しない）
     */
    @PostMapping("/batch")
    public ResponseEntity<List<PhotoDetailResponse>> getPhotoDetailsBatch(
            @Valid @RequestBody PhotoBatchRequest request,
            Authentication authentication
    ) {
        String email = authentication != null ? authentication.getName() : null;
        List<PhotoDetailResponse> response = photoService.getPhotoDetailsBatch(request.getPhotoIds(), email);
        return ResponseEntity.ok(response);
    }

    /**
     * 写真アップロード用の署名付きURLを取得する
     * Spec#9: 写真アップロード処理
     * Spec#162: 停止中のアカウントと、直近24時間の上限に達した人には発行しない
     *
     * @param request リクエストボディ（extension, contentType）
     * @param authentication 認証情報
     * @return 署名付きURLとオブジェクトキー
     */
    @PostMapping("/upload-url")
    public ResponseEntity<UploadUrlResponse> getUploadUrl(
            @Valid @RequestBody UploadUrlRequest request,
            Authentication authentication
    ) {
        // 拡張子のバリデーション
        if (!ALLOWED_IMAGE_EXTENSIONS.contains(request.getExtension().toLowerCase())) {
            throw new InvalidRequestException(ErrorCodes.UNSUPPORTED_FILE_TYPE, "対応していないファイル形式です");
        }

        String email = authentication.getName();
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException("ユーザーが見つかりません"));

        postQuotaService.consumeUploadUrl(user);

        // Spec#131: crop 情報がリクエストにあれば S3 metadata 経由で Lambda に渡す
        S3Service.UploadUrlResult result = s3Service.generatePresignedUploadUrl(
                UploadKey.PHOTO_FOLDER,
                user.getId(),
                request.getExtension(),
                request.getContentType(),
                request.getCropCenterX(),
                request.getCropCenterY(),
                request.getCropZoom()
        );

        UploadUrlResponse response = new UploadUrlResponse(result.getUploadUrl(), result.getObjectKey());
        return ResponseEntity.ok(response);
    }

    /**
     * Spec#54: 写真のモデレーションステータスを取得する（ポーリング用）
     *
     * @param photoId 写真ID
     * @param authentication 認証情報
     * @return モデレーションステータス
     */
    @GetMapping("/{photoId:\\d+}/status")
    public ResponseEntity<java.util.Map<String, Object>> getPhotoStatus(
            @PathVariable Long photoId,
            Authentication authentication
    ) {
        if (authentication == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        String email = authentication.getName();
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException("ユーザーが見つかりません"));

        com.photlas.backend.entity.Photo photo = photoService.getPhotoForOwner(photoId, user.getId());
        return ResponseEntity.ok(java.util.Map.of(
                "photo_id", photo.getPhotoId().toString(),
                "moderation_status", photo.getModerationStatus()
        ));
    }

    /**
     * Spec#162: 複数の写真の審査の状態をまとめて返す（投稿後の確認用）。
     * 自分の写真だけを返し、ほかの人の写真や、ない写真は結果に含めない（エラーにもしない）。
     *
     * @param photoIds 写真 ID（1〜20個）
     * @param authentication 認証情報
     * @return 写真ごとの審査の状態（順序は保証しない）
     */
    @GetMapping("/statuses")
    public ResponseEntity<List<PhotoStatusResponse>> getPhotoStatuses(
            @RequestParam("ids") List<Long> photoIds,
            Authentication authentication
    ) {
        // "1,,2" のような空の値は、Spring が null に変える
        if (photoIds.isEmpty() || photoIds.size() > MAX_STATUS_COUNT || photoIds.stream().anyMatch(Objects::isNull)) {
            throw new IllegalArgumentException("ids は1〜20個の写真 ID で指定してください");
        }
        return ResponseEntity.ok(photoService.getPhotoStatuses(photoIds, authentication.getName()));
    }

    /**
     * Spec#61: 写真メタデータを更新する
     *
     * @param photoId 写真ID
     * @param request 更新リクエスト
     * @param authentication 認証情報
     * @return 更新後の写真詳細情報
     */
    @PutMapping("/{photoId:\\d+}")
    public ResponseEntity<PhotoDetailResponse> updatePhoto(
            @PathVariable Long photoId,
            @Valid @RequestBody UpdatePhotoRequest request,
            Authentication authentication
    ) {
        String email = authentication.getName();
        PhotoDetailResponse response = photoService.updatePhoto(photoId, request, email);
        return ResponseEntity.ok(response);
    }

    /**
     * Spec#57: ユーザーが自分の写真を削除する
     *
     * @param photoId 写真ID
     * @param authentication 認証情報
     * @return 204 No Content
     */
    @DeleteMapping("/{photoId:\\d+}")
    public ResponseEntity<Void> deletePhoto(
            @PathVariable Long photoId,
            Authentication authentication
    ) {
        String email = authentication.getName();
        photoService.deletePhoto(photoId, email);
        return ResponseEntity.noContent().build();
    }
}
