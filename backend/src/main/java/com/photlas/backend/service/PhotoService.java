package com.photlas.backend.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.photlas.backend.dto.CachedAnalyzeResult;
import com.photlas.backend.dto.CreatePhotoRequest;
import com.photlas.backend.dto.LabelMappingResult;
import com.photlas.backend.dto.PhotoDetailResponse;
import com.photlas.backend.dto.PhotoResponse;
import com.photlas.backend.dto.PhotoStatusResponse;
import com.photlas.backend.dto.TagSuggestion;
import com.photlas.backend.dto.UpdatePhotoRequest;
import com.photlas.backend.entity.Category;
import com.photlas.backend.entity.Photo;
import com.photlas.backend.entity.PhotoAiPrediction;
import com.photlas.backend.entity.PhotoTag;
import com.photlas.backend.entity.Spot;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.CategoryNotFoundException;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.exception.PhotoAlreadyPostedException;
import com.photlas.backend.exception.PhotoNotFoundException;
import com.photlas.backend.exception.SpotNotFoundException;
import com.photlas.backend.exception.UserNotFoundException;
import com.photlas.backend.repository.CategoryRepository;
import com.photlas.backend.repository.FavoriteRepository;
import com.photlas.backend.repository.ModerationDetailRepository;
import com.photlas.backend.repository.PhotoAiPredictionRepository;
import com.photlas.backend.repository.PhotoCategoryRepository;
import com.photlas.backend.repository.PhotoRepository;
import com.photlas.backend.repository.ReportRepository;
import com.photlas.backend.repository.SpotRepository;
import com.photlas.backend.repository.UserRepository;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.util.TakenAtFormat;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 写真サービス
 * 写真の投稿・取得などのビジネスロジックを提供します。
 */
@Service
public class PhotoService {

    private static final Logger logger = LoggerFactory.getLogger(PhotoService.class);

    private static final String ERROR_PHOTO_NOT_FOUND = "写真が見つかりません";
    private static final String ERROR_USER_NOT_FOUND = "ユーザーが見つかりません";
    private static final String ERROR_SPOT_NOT_FOUND = "スポットが見つかりません";

    /** Spec#119: photo_ai_predictions.model_name の固定値（現状 Rekognition のみ）。 */
    private static final String AI_MODEL_NAME = "rekognition-detect-labels";

    private final PhotoRepository photoRepository;
    private final SpotRepository spotRepository;
    private final CategoryRepository categoryRepository;
    private final UserRepository userRepository;
    private final FavoriteRepository favoriteRepository;
    private final S3Service s3Service;
    private final AccountSuspensionService accountSuspensionService;
    private final PhotoCategoryRepository photoCategoryRepository;
    private final ReportRepository reportRepository;
    private final ModerationDetailRepository moderationDetailRepository;
    private final PhotoAiPredictionRepository photoAiPredictionRepository;
    private final AiPredictionCacheService aiPredictionCacheService;
    private final ObjectMapper objectMapper;
    private final TagService tagService;
    private final PostQuotaService postQuotaService;
    private final RowLockService rowLockService;
    private final UploadResultService uploadResultService;
    private final TransactionTemplate transactionTemplate;

    public PhotoService(
            PhotoRepository photoRepository,
            SpotRepository spotRepository,
            CategoryRepository categoryRepository,
            UserRepository userRepository,
            FavoriteRepository favoriteRepository,
            S3Service s3Service,
            AccountSuspensionService accountSuspensionService,
            PhotoCategoryRepository photoCategoryRepository,
            ReportRepository reportRepository,
            ModerationDetailRepository moderationDetailRepository,
            PhotoAiPredictionRepository photoAiPredictionRepository,
            AiPredictionCacheService aiPredictionCacheService,
            TagService tagService,
            ObjectMapper objectMapper,
            PostQuotaService postQuotaService,
            RowLockService rowLockService,
            UploadResultService uploadResultService,
            PlatformTransactionManager transactionManager
    ) {
        this.photoRepository = photoRepository;
        this.spotRepository = spotRepository;
        this.categoryRepository = categoryRepository;
        this.userRepository = userRepository;
        this.favoriteRepository = favoriteRepository;
        this.s3Service = s3Service;
        this.accountSuspensionService = accountSuspensionService;
        this.photoCategoryRepository = photoCategoryRepository;
        this.reportRepository = reportRepository;
        this.moderationDetailRepository = moderationDetailRepository;
        this.photoAiPredictionRepository = photoAiPredictionRepository;
        this.aiPredictionCacheService = aiPredictionCacheService;
        this.tagService = tagService;
        this.objectMapper = objectMapper;
        this.postQuotaService = postQuotaService;
        this.rowLockService = rowLockService;
        this.uploadResultService = uploadResultService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    /**
     * 写真を投稿する
     *
     * <p>Spec#162: S3 との通信は時間がかかるため、ファイルの確認はユーザーの行をロックする前に済ませ、
     * ロックの中では DB の処理とタグ付けだけを行う。
     *
     * @param request 写真投稿リクエスト
     * @param email ログイン中ユーザーのメールアドレス
     * @return 作成された写真の詳細情報
     */
    public PhotoResponse createPhoto(CreatePhotoRequest request, String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));
        // Spec#161: 形式と範囲は @ValidTakenAt で確認済み。スポットを作る前に読み、読めなければ何も作らずに断る
        LocalDateTime takenAt = TakenAtFormat.parse(request.getTakenAt())
                .orElseThrow(() -> new IllegalArgumentException("撮影日時の形式が不正です"));
        validateUploadedFile(request.getS3ObjectKey(), user);

        PhotoResponse response = transactionTemplate.execute(
                status -> savePostedPhoto(request, user.getId(), takenAt));
        registerThumbnail(request.getS3ObjectKey());
        return response;
    }

    /** Spec#162: ロックの前に、このファイルを投稿してよいかを確かめる。 */
    private void validateUploadedFile(String s3ObjectKey, User user) {
        // ほかの人のファイルや、プロフィール画像のファイルを、自分の写真として投稿させない
        if (!s3ObjectKey.startsWith("uploads/" + user.getId() + "/")) {
            throw new IllegalArgumentException("投稿できないオブジェクトキーです");
        }
        // 停止された直後や、隔離でファイルが移ったあとの送り直しも「投稿済み」と伝えるため、最初に確かめる
        validateNotPostedYet(s3ObjectKey, user.getId());
        accountSuspensionService.validateNotSuspended(user);
        // 隔離したファイルは移してあることもあるため、S3 のファイルより先に確かめる
        validateNotQuarantined(s3ObjectKey);
        if (!s3Service.existsInS3(s3ObjectKey)) {
            throw new InvalidRequestException(ErrorCodes.UPLOAD_NOT_FOUND, "S3上にファイルが存在しません");
        }
    }

    /** Spec#162: 投稿する前に審査で隔離されたファイルは、投稿させない。 */
    private void validateNotQuarantined(String s3ObjectKey) {
        if (uploadResultService.isQuarantined(s3ObjectKey)) {
            throw new InvalidRequestException(ErrorCodes.UPLOAD_QUARANTINED, "審査で隔離されたファイルは投稿できません");
        }
    }

    private void validateNotPostedYet(String s3ObjectKey, Long userId) {
        List<String> possibleKeys = List.of(s3ObjectKey, QuarantineService.toQuarantinedKey(s3ObjectKey));
        photoRepository.findFirstByUserIdAndS3ObjectKeyIn(userId, possibleKeys).ifPresent(photo -> {
            throw new PhotoAlreadyPostedException(photo.getPhotoId());
        });
    }

    /**
     * Spec#162: ユーザーの行をロックしてから、投稿の枠を確かめて写真を保存する。
     * 2枚を同時に送ったり、別のタブから送ったりしても、上限を超えないようにするため。
     */
    private PhotoResponse savePostedPhoto(CreatePhotoRequest request, Long userId, LocalDateTime takenAt) {
        User user = lockUserForPosting(request.getS3ObjectKey(), userId);
        Spot spot = findOrCreateSpot(request, user);
        List<Category> categories = (request.getCategories() != null && !request.getCategories().isEmpty())
                ? convertCategoriesToEntities(request.getCategories())
                : new ArrayList<>();

        // Spec#100: DB 保存の前に元画像のタグを registered に更新する。
        // タグ更新が失敗した場合は DB 保存を行わずエラーを返す
        // （ファイルが pending タグのまま残れば、ライフサイクルルールで自動削除される）。
        s3Service.updateObjectTag(
                request.getS3ObjectKey(),
                S3Service.STATUS_TAG_KEY,
                S3Service.STATUS_TAG_VALUE_REGISTERED);

        Photo photo = buildPhoto(request, takenAt);
        photo.setUserId(userId);
        photo.setSpotId(spot.getSpotId());
        photo.setCategories(categories);
        Photo savedPhoto = photoRepository.save(photo);
        logger.info("写真を投稿しました: photoId={}, userId={}, spotId={}",
                savedPhoto.getPhotoId(), userId, spot.getSpotId());
        saveAnalyzeResult(savedPhoto.getPhotoId(), request, categories);
        uploadResultService.applyToPostedPhoto(savedPhoto);
        // 新規投稿なのでis_favoritedはfalse
        return buildPhotoResponse(savedPhoto, spot, user, false);
    }

    /** Spec#162: ユーザーの行をロックし、待つあいだに変わりうることを確かめ直す。 */
    private User lockUserForPosting(String s3ObjectKey, Long userId) {
        User user = rowLockService.lockUser(userId);
        // 同じ写真が同時に送られると、ロックを待つあいだに投稿が済んでいることがある
        validateNotPostedYet(s3ObjectKey, userId);
        // S3 のファイルを確かめているあいだに、隔離の結果が届いていることがある
        validateNotQuarantined(s3ObjectKey);
        postQuotaService.validateCanPost(userId);
        return user;
    }

    private Photo buildPhoto(CreatePhotoRequest request, LocalDateTime takenAt) {
        Photo photo = new Photo();
        photo.setS3ObjectKey(request.getS3ObjectKey());
        photo.setPlaceName(request.getPlaceName());
        photo.setShotAt(takenAt);
        photo.setShotAtOffsetMinutes(request.getTakenAtOffsetMinutes());
        photo.setShotAtOffsetSource(request.getTakenAtOffsetSource());
        photo.setWeather(request.getWeather());
        photo.setTimeOfDay(calculateTimeOfDay(takenAt));
        photo.setLatitude(request.getLatitude());
        photo.setLongitude(request.getLongitude());
        applyLocationSource(photo, request);
        photo.setCropCenterX(request.getCropCenterX());
        photo.setCropCenterY(request.getCropCenterY());
        photo.setCropZoom(request.getCropZoom());
        applyCameraInfo(photo, request);
        return photo;
    }

    /** Spec#165: 撮影場所の出どころと信頼度を入れる。組として正しいことは @ValidLocationSource で確認済み。 */
    private static void applyLocationSource(Photo photo, CreatePhotoRequest request) {
        int source = resolveLocationSource(request);
        photo.setLocationSource(source);
        photo.setLocationConfidence(request.getLocationConfidence());
        photo.setLocationFromExif(source == CodeConstants.LOCATION_SOURCE_EXIF_GPS);
    }

    /** 更新前の画面は出どころを送らないので、GPS の写真かどうかから決める。 */
    private static int resolveLocationSource(CreatePhotoRequest request) {
        if (request.getLocationSource() != null) {
            return request.getLocationSource();
        }
        return Boolean.TRUE.equals(request.getLocationFromExif())
                ? CodeConstants.LOCATION_SOURCE_EXIF_GPS
                : CodeConstants.LOCATION_SOURCE_MANUAL;
    }

    private void applyCameraInfo(Photo photo, CreatePhotoRequest request) {
        photo.setDeviceType(request.getDeviceType());
        photo.setCameraBody(request.getCameraBody());
        photo.setCameraLens(request.getCameraLens());
        photo.setFocalLength35mm(request.getFocalLength35mm());
        photo.setFValue(request.getFValue());
        photo.setShutterSpeed(request.getShutterSpeed());
        photo.setIso(request.getIso());
        photo.setImageWidth(request.getImageWidth());
        photo.setImageHeight(request.getImageHeight());
    }

    /** AI の判定の記録と、キーワードを保存する。 */
    private void saveAnalyzeResult(Long photoId, CreatePhotoRequest request, List<Category> categories) {
        // Spec#136 §4.4.2: cache を一度だけ取得して両処理で共有
        // （savePhotoAiPrediction が中で delete してしまうと savePhotoTags が
        //  ai_confidence を引けず、常に NULL になるバグを防ぐ）
        Optional<CachedAnalyzeResult> cached = Optional.ofNullable(request.getAnalyzeToken())
                .flatMap(aiPredictionCacheService::findValid);

        // Spec#119: photo_ai_predictions 保存（pre-fetched 値を渡す）
        cached.ifPresent(c -> savePhotoAiPrediction(photoId, request, categories, c.labelMapping()));

        // Spec#135 + #136: photo_tags 保存（suggestedTags は cache 不在時は空リスト）
        List<TagSuggestion> suggestedTags =
                cached.map(CachedAnalyzeResult::suggestedTags).orElse(List.of());
        savePhotoTags(photoId, request, suggestedTags);

        // 使い切り削除: 両処理が完了してから一度だけ
        if (cached.isPresent()) {
            aiPredictionCacheService.delete(request.getAnalyzeToken());
        }
    }

    /**
     * Spec#100: サムネイルのタグもベストエフォートで registered に更新する。
     * Lambda が先にサムネイルを生成済みであれば即座に追従し、まだ未生成なら本処理は失敗するが
     * その場合は Lambda 側が二重チェック方式で源画像の registered タグをコピーする。
     * タグを付けないと、先にできていたサムネイルが pending のまま1日で自動削除される。
     */
    private void registerThumbnail(String s3ObjectKey) {
        String thumbnailKey = s3Service.deriveThumbnailKey(s3ObjectKey);
        try {
            s3Service.updateObjectTag(
                    thumbnailKey,
                    S3Service.STATUS_TAG_KEY,
                    S3Service.STATUS_TAG_VALUE_REGISTERED);
        } catch (Exception e) {
            logger.info("サムネイルのタグ更新をスキップ（未生成または一時エラー）: thumbnailKey={}, reason={}",
                    thumbnailKey, e.getMessage());
        }
    }

    /**
     * Spec#162: 自分の写真の審査の状態をまとめて返す。
     * 本人が削除した写真も、削除済みの状態で返す（結果にないと、画面が「審査中」と数えてしまうため）。
     *
     * @param photoIds 写真 ID のリスト
     * @param email ログイン中ユーザーのメールアドレス
     * @return 自分の写真だけの、写真ごとの審査の状態
     */
    @Transactional(readOnly = true)
    public List<PhotoStatusResponse> getPhotoStatuses(List<Long> photoIds, String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));
        return photoRepository.findByUserIdAndPhotoIdIn(user.getId(), photoIds).stream()
                .map(photo -> new PhotoStatusResponse(photo.getPhotoId(), photo.getModerationStatus()))
                .toList();
    }

    /**
     * 写真詳細を取得する
     *
     * @param photoId 写真ID
     * @param email ログイン中ユーザーのメールアドレス（未認証の場合はnull）
     * @return 写真の詳細情報
     */
    /**
     * Spec#122: 写真詳細をバッチ取得する。
     *
     * 認可されていない写真（モデレーションステータス・退会済みオーナー・存在しない photoId）は
     * silent skip し、認可された写真の詳細だけを返す（best-effort prefetch 用）。
     *
     * 内部的には各 photoId について getPhotoDetail と同じ認可ロジックを通すため、
     * 単発エンドポイントとアクセス制御の挙動が一致する。
     *
     * @param photoIds 取得したい写真ID のリスト
     * @param email ログイン中ユーザーのメールアドレス（未認証の場合は null）
     * @return 認可された写真詳細のリスト。順序は request 順を保証しない
     */
    @Transactional(readOnly = true)
    public List<PhotoDetailResponse> getPhotoDetailsBatch(List<Long> photoIds, String email) {
        if (photoIds == null || photoIds.isEmpty()) {
            return List.of();
        }
        List<PhotoDetailResponse> result = new ArrayList<>();
        for (Long photoId : photoIds) {
            try {
                result.add(getPhotoDetail(photoId, email));
            } catch (PhotoNotFoundException | SpotNotFoundException | UserNotFoundException e) {
                // silent skip: 認可されていない写真・存在しない写真は best-effort で除外する
            }
        }
        return result;
    }

    @Transactional(readOnly = true)
    public PhotoDetailResponse getPhotoDetail(Long photoId, String email) {
        Photo photo = photoRepository.findById(photoId)
                .orElseThrow(() -> new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND));

        // Spec#54: モデレーションステータスによるアクセス制御
        User currentUser = (email != null) ? userRepository.findByEmail(email).orElse(null) : null;
        validatePhotoVisibility(photo, currentUser);

        Spot spot = spotRepository.findById(photo.getSpotId())
                .orElseThrow(() -> new SpotNotFoundException(ERROR_SPOT_NOT_FOUND));

        User user = userRepository.findById(photo.getUserId())
                .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));

        // Spec#72: 退会済みユーザーの写真は非公開
        if (user.getDeletedAt() != null) {
            throw new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND);
        }

        // お気に入り状態をチェック
        boolean isFavorited = false;
        if (currentUser != null) {
            isFavorited = favoriteRepository.findByUserIdAndPhotoId(currentUser.getId(), photoId).isPresent();
        }

        // Spec#30: お気に入り数を取得
        long favoriteCount = favoriteRepository.countByPhotoId(photoId);

        return buildPhotoDetailResponse(photo, spot, user, isFavorited, favoriteCount);
    }


    /**
     * ユーザーの投稿写真一覧を取得する（ページネーション対応）
     *
     * @param userId 対象ユーザーのID
     * @param pageable ページネーション情報
     * @param email ログイン中ユーザーのメールアドレス（未認証の場合はnull）
     * @return ページネーション情報を含む写真一覧レスポンス
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getUserPhotos(Long userId, Pageable pageable, String email) {
        // ログインユーザー情報を取得
        User currentUser = null;
        if (email != null) {
            currentUser = userRepository.findByEmail(email).orElse(null);
        }

        // Spec#54: モデレーションステータスによるフィルタリング
        Collection<Integer> visibleStatuses = getVisibleStatuses(userId, currentUser);
        Page<Photo> photoPage = photoRepository.findByUserIdAndModerationStatusInOrderByCreatedAtDesc(
                userId, visibleStatuses, pageable);

        final User finalCurrentUser = currentUser;

        Page<PhotoResponse> photoResponses = photoPage.map(photo -> {
            Spot spot = spotRepository.findById(photo.getSpotId())
                    .orElseThrow(() -> new SpotNotFoundException(ERROR_SPOT_NOT_FOUND));
            User photoUser = userRepository.findById(photo.getUserId())
                    .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));

            boolean isFavorited = false;
            if (finalCurrentUser != null) {
                isFavorited = favoriteRepository.findByUserIdAndPhotoId(
                        finalCurrentUser.getId(), photo.getPhotoId()).isPresent();
            }
            long favoriteCount = favoriteRepository.countByPhotoId(photo.getPhotoId());

            return buildPhotoResponse(photo, spot, photoUser, isFavorited, favoriteCount);
        });

        Map<String, Object> response = new HashMap<>();
        response.put("content", photoResponses.getContent());

        Map<String, Object> pageableInfo = new HashMap<>();
        pageableInfo.put("page_number", photoResponses.getNumber());
        pageableInfo.put("page_size", photoResponses.getSize());
        response.put("pageable", pageableInfo);

        response.put("total_pages", photoResponses.getTotalPages());
        response.put("total_elements", photoResponses.getTotalElements());
        response.put("last", photoResponses.isLast());

        return response;
    }

    /**
     * Spec#57: ユーザーが自分の写真を削除する（ソフトデリート）
     *
     * @param photoId 写真ID
     * @param email ログイン中ユーザーのメールアドレス
     * @throws PhotoNotFoundException 写真が見つからないか、既にREMOVEDの場合
     * @throws org.springframework.security.access.AccessDeniedException オーナーでない場合
     */
    @Transactional
    public void deletePhoto(Long photoId, String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));

        Photo photo = photoRepository.findById(photoId)
                .orElseThrow(() -> new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND));

        if (Integer.valueOf(CodeConstants.MODERATION_STATUS_REMOVED).equals(photo.getModerationStatus())) {
            throw new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND);
        }

        if (!photo.getUserId().equals(user.getId())) {
            throw new org.springframework.security.access.AccessDeniedException("この写真を削除する権限がありません");
        }

        // 関連レコードの削除
        photoCategoryRepository.deleteByPhotoId(photoId);
        reportRepository.deleteByTargetTypeAndTargetId(CodeConstants.TARGET_TYPE_PHOTO, photoId);
        moderationDetailRepository.deleteByTargetTypeAndTargetId(CodeConstants.TARGET_TYPE_PHOTO, photoId);

        // ソフトデリート
        photo.setModerationStatus(CodeConstants.MODERATION_STATUS_REMOVED);
        photoRepository.save(photo);

        logger.info("写真を削除しました: photoId={}, userId={}", photoId, user.getId());
    }

    /**
     * Spec#61: 写真メタデータを更新する
     *
     * @param photoId 写真ID
     * @param request 更新リクエスト
     * @param email ログイン中ユーザーのメールアドレス
     * @return 更新後の写真詳細レスポンス
     * @throws PhotoNotFoundException 写真が見つからないか、既にREMOVEDの場合
     * @throws org.springframework.security.access.AccessDeniedException オーナーでない場合
     */
    @Transactional
    public PhotoDetailResponse updatePhoto(Long photoId, UpdatePhotoRequest request, String email) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new UserNotFoundException(ERROR_USER_NOT_FOUND));

        Photo photo = photoRepository.findById(photoId)
                .orElseThrow(() -> new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND));

        if (Integer.valueOf(CodeConstants.MODERATION_STATUS_REMOVED).equals(photo.getModerationStatus())) {
            throw new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND);
        }

        if (!photo.getUserId().equals(user.getId())) {
            throw new org.springframework.security.access.AccessDeniedException("この写真を編集する権限がありません");
        }

        // フィールド更新
        if (Boolean.TRUE.equals(request.getClearWeather())) {
            photo.setWeather(null);
        } else if (request.getWeather() != null) {
            photo.setWeather(request.getWeather());
        }
        if (request.getPlaceName() != null) {
            photo.setPlaceName(request.getPlaceName());
        }
        if (request.getCategories() != null) {
            List<Category> categories = convertCategoriesToEntities(request.getCategories());
            photo.setCategories(categories);
        }

        Photo savedPhoto = photoRepository.save(photo);

        // Spec#135 追補（編集対応）: 詳細カテゴリー（キーワード）を置き換える。
        // null は「変更なし」、空リストは「全消去」、要素ありは「その内容へ置換」。
        if (request.getTagIds() != null) {
            tagService.replacePhotoTags(photoId, request.getTagIds());
        }

        Spot spot = spotRepository.findById(photo.getSpotId())
                .orElseThrow(() -> new SpotNotFoundException(ERROR_SPOT_NOT_FOUND));

        logger.info("写真を更新しました: photoId={}, userId={}", photoId, user.getId());

        return buildPhotoDetailResponse(savedPhoto, spot, user, false, 0L);
    }

    /**
     * スポットを検索または新規作成する
     * 半径200m以内に既存スポットがあれば最も近いものを返し、なければ新規作成する
     */
    private Spot findOrCreateSpot(CreatePhotoRequest request, User user) {
        List<Spot> nearbySpots = spotRepository.findSpotsWithin200m(
                request.getLatitude(),
                request.getLongitude()
        );

        if (!nearbySpots.isEmpty()) {
            // 最も近いスポット（先頭）を返す
            Spot closestSpot = nearbySpots.get(0);
            logger.info("既存スポットを使用: spotId={}", closestSpot.getSpotId());
            return closestSpot;
        } else {
            // 新規スポットを作成
            Spot newSpot = new Spot();
            newSpot.setLatitude(request.getLatitude());
            newSpot.setLongitude(request.getLongitude());
            newSpot.setCreatedByUserId(user.getId());

            Spot savedSpot = spotRepository.save(newSpot);
            logger.info("新規スポットを作成: spotId={}", savedSpot.getSpotId());
            return savedSpot;
        }
    }

    /**
     * カテゴリ名のリストをCategoryエンティティのリストに変換する
     * 存在しないカテゴリ名があれば例外をスローする
     */
    private List<Category> convertCategoriesToEntities(List<String> categoryNames) {
        List<Category> categories = new ArrayList<>();

        for (String categoryName : categoryNames) {
            Category category = categoryRepository.findByName(categoryName)
                    .orElseThrow(() -> new CategoryNotFoundException(
                            "カテゴリが見つかりません: " + categoryName
                    ));
            categories.add(category);
        }

        return categories;
    }

    /**
     * PhotoResponseを構築する
     */
    private PhotoResponse buildPhotoResponse(Photo photo, Spot spot, User user, boolean isFavorited) {
        return buildPhotoResponse(photo, spot, user, isFavorited, 0L);
    }

    /**
     * コンテンツポリシー違反によりブロックされた写真かどうかを判定する
     */
    private boolean isBlockedContent(Photo photo) {
        return CodeConstants.isBlockedContent(photo.getModerationStatus());
    }

    private PhotoResponse buildPhotoResponse(Photo photo, Spot spot, User user, boolean isFavorited, long favoriteCount) {
        boolean isBlocked = isBlockedContent(photo);
        String imageUrl = isBlocked
                ? s3Service.generateCdnUrl(CodeConstants.BLOCKED_CONTENT_IMAGE_KEY)
                : s3Service.generateCdnUrl(photo.getS3ObjectKey());

        PhotoResponse.PhotoDTO photoDTO = new PhotoResponse.PhotoDTO(
                photo.getPhotoId(),
                imageUrl,
                photo.getShotAt().format(DateTimeFormatter.ISO_DATE_TIME),
                photo.getWeather(),
                isFavorited,
                favoriteCount
        );

        // 施設名・店名を設定
        photoDTO.setPlaceName(photo.getPlaceName());

        // ピンポイント座標を設定
        photoDTO.setLatitude(photo.getLatitude());
        photoDTO.setLongitude(photo.getLongitude());

        // クロップ情報を設定
        photoDTO.setCropCenterX(photo.getCropCenterX());
        photoDTO.setCropCenterY(photo.getCropCenterY());
        photoDTO.setCropZoom(photo.getCropZoom());

        // Spec#54: モデレーションステータスを設定
        if (photo.getModerationStatus() != null) {
            photoDTO.setModerationStatus(photo.getModerationStatus());
        }

        // Spec#59: サムネイルURLを設定（ブロック時は黒色画像）
        photoDTO.setThumbnailUrl(isBlocked
                ? s3Service.generateCdnUrl(CodeConstants.BLOCKED_CONTENT_IMAGE_KEY)
                : s3Service.generateThumbnailCdnUrl(photo.getS3ObjectKey()));

        // Spec#125: LQIP（低品質プレースホルダー）を設定。ブロック時は null（実画像漏れ防止）
        if (!isBlocked) {
            photoDTO.setLqipDataUrl(photo.getLqipDataUrl());
        }

        // カテゴリ名リストを設定
        if (photo.getCategories() != null && !photo.getCategories().isEmpty()) {
            photoDTO.setCategories(
                photo.getCategories().stream()
                    .map(Category::getName)
                    .collect(Collectors.toList())
            );
        }

        // EXIF情報を設定（1つでも値があればExifDTOを生成）
        PhotoResponse.ExifDTO exifDTO = buildExifDTO(photo);
        photoDTO.setExif(exifDTO);

        PhotoResponse.SpotDTO spotDTO = new PhotoResponse.SpotDTO(
                spot.getSpotId(),
                spot.getLatitude(),
                spot.getLongitude()
        );

        PhotoResponse.UserDTO userDTO = new PhotoResponse.UserDTO(
                user.getId(),
                user.getUsername()
        );
        if (user.getProfileImageS3Key() != null) {
            userDTO.setProfileImageUrl(s3Service.generateCdnUrl(user.getProfileImageS3Key()));
        }

        return new PhotoResponse(photoDTO, spotDTO, userDTO);
    }

    /**
     * Spec#54: 写真の閲覧権限を検証する
     * REMOVED: 誰も閲覧不可
     * PENDING_REVIEW, QUARANTINED: 投稿者本人のみ閲覧可能
     * PUBLISHED: 誰でも閲覧可能
     *
     * @param photo 対象の写真
     * @param currentUser リクエスト者（未認証の場合はnull）
     * @throws PhotoNotFoundException 閲覧権限がない場合
     */
    private void validatePhotoVisibility(Photo photo, User currentUser) {
        Integer status = photo.getModerationStatus();

        if (Integer.valueOf(CodeConstants.MODERATION_STATUS_REMOVED).equals(status)) {
            throw new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND);
        }

        if (Integer.valueOf(CodeConstants.MODERATION_STATUS_PENDING_REVIEW).equals(status)
                || Integer.valueOf(CodeConstants.MODERATION_STATUS_QUARANTINED).equals(status)) {
            boolean isOwner = currentUser != null && currentUser.getId().equals(photo.getUserId());
            if (!isOwner) {
                throw new PhotoNotFoundException(ERROR_PHOTO_NOT_FOUND);
            }
        }
    }

    /**
     * Spec#54: リクエスト者に対して表示可能なモデレーションステータスを返す
     *
     * @param targetUserId 対象ユーザーのID
     * @param currentUser リクエスト者（未認証の場合はnull）
     * @return 表示可能なステータスのコレクション
     */
    private Collection<Integer> getVisibleStatuses(Long targetUserId, User currentUser) {
        if (currentUser != null && currentUser.getId().equals(targetUserId)) {
            // 投稿者本人: PENDING_REVIEW, PUBLISHED, QUARANTINED が閲覧可能
            return List.of(CodeConstants.MODERATION_STATUS_PENDING_REVIEW, CodeConstants.MODERATION_STATUS_PUBLISHED, CodeConstants.MODERATION_STATUS_QUARANTINED);
        }
        // 他ユーザー・未認証: PUBLISHEDのみ
        return List.of(CodeConstants.MODERATION_STATUS_PUBLISHED);
    }

    /**
     * 撮影日時から時間帯を自動判定する
     *
     * @param shotAt 撮影日時（nullの場合はnullを返す）
     * @return 時間帯の数値コード（CodeConstants.TIME_OF_DAY_*）
     */
    private Integer calculateTimeOfDay(LocalDateTime shotAt) {
        if (shotAt == null) {
            return null;
        }
        int hour = shotAt.getHour();
        if (hour >= 5 && hour <= 9) {
            return CodeConstants.TIME_OF_DAY_MORNING;
        } else if (hour >= 10 && hour <= 15) {
            return CodeConstants.TIME_OF_DAY_DAY;
        } else if (hour >= 16 && hour <= 17) {
            return CodeConstants.TIME_OF_DAY_EVENING;
        } else {
            return CodeConstants.TIME_OF_DAY_NIGHT;
        }
    }

    /**
     * Photo エンティティからExifDTOを構築する
     * EXIF情報が全てnullの場合はnullを返す
     */
    private PhotoResponse.ExifDTO buildExifDTO(Photo photo) {
        boolean hasAnyExif = photo.getCameraBody() != null
                || photo.getCameraLens() != null
                || photo.getFocalLength35mm() != null
                || photo.getFValue() != null
                || photo.getShutterSpeed() != null
                || photo.getIso() != null
                || photo.getImageWidth() != null
                || photo.getImageHeight() != null;

        if (!hasAnyExif) {
            return null;
        }

        PhotoResponse.ExifDTO exifDTO = new PhotoResponse.ExifDTO();
        exifDTO.setCameraBody(photo.getCameraBody());
        exifDTO.setCameraLens(photo.getCameraLens());
        exifDTO.setFocalLength35mm(photo.getFocalLength35mm());
        exifDTO.setFValue(photo.getFValue());
        exifDTO.setShutterSpeed(photo.getShutterSpeed());
        exifDTO.setIso(photo.getIso());
        exifDTO.setImageWidth(photo.getImageWidth());
        exifDTO.setImageHeight(photo.getImageHeight());
        return exifDTO;
    }

    /**
     * Spec#88: PhotoDetailResponseを構築する
     *
     * @param photo 写真エンティティ
     * @param spot スポットエンティティ
     * @param user ユーザーエンティティ
     * @param isFavorited リクエスト者がお気に入り登録しているか
     * @param favoriteCount お気に入り数
     * @return 写真詳細レスポンス
     */
    private PhotoDetailResponse buildPhotoDetailResponse(Photo photo, Spot spot, User user,
                                                          boolean isFavorited, long favoriteCount) {
        boolean isBlocked = isBlockedContent(photo);

        String standardUrl = isBlocked
                ? s3Service.generateCdnUrl(CodeConstants.BLOCKED_CONTENT_IMAGE_KEY)
                : s3Service.generateCdnUrl(photo.getS3ObjectKey());
        String thumbnailUrl = isBlocked
                ? s3Service.generateCdnUrl(CodeConstants.BLOCKED_CONTENT_IMAGE_KEY)
                : s3Service.generateThumbnailCdnUrl(photo.getS3ObjectKey());
        // Spec#125: ブロック中の写真は LQIP も漏らさない（thumbnail URL と同じ整合）
        String lqip = isBlocked ? null : photo.getLqipDataUrl();

        PhotoDetailResponse response = new PhotoDetailResponse();
        response.setPhotoId(photo.getPhotoId());
        response.setImageUrls(new PhotoDetailResponse.ImageUrls(thumbnailUrl, standardUrl, standardUrl, lqip));
        response.setPlaceName(photo.getPlaceName());
        response.setShotAt(photo.getShotAt());
        response.setWeather(photo.getWeather());
        response.setIsFavorited(isFavorited);
        response.setFavoriteCount(favoriteCount);
        response.setLatitude(photo.getLatitude());
        response.setLongitude(photo.getLongitude());
        response.setCropCenterX(photo.getCropCenterX());
        response.setCropCenterY(photo.getCropCenterY());
        response.setCropZoom(photo.getCropZoom());
        response.setModerationStatus(photo.getModerationStatus());
        response.setHasSuggestionDistanceLimit(CodeConstants.hasSuggestionDistanceLimit(photo.getLocationSource()));

        if (photo.getCategories() != null && !photo.getCategories().isEmpty()) {
            response.setCategories(
                photo.getCategories().stream()
                    .map(Category::getName)
                    .collect(Collectors.toList())
            );
        }

        response.setCameraInfo(buildCameraInfo(photo));

        PhotoDetailResponse.UserInfo userInfo = new PhotoDetailResponse.UserInfo();
        userInfo.setUserId(user.getId());
        userInfo.setUsername(user.getUsername());
        if (user.getProfileImageS3Key() != null) {
            userInfo.setProfileImageUrl(s3Service.generateCdnUrl(user.getProfileImageS3Key()));
        }
        response.setUser(userInfo);

        response.setSpot(new PhotoDetailResponse.SpotInfo(spot.getSpotId(), spot.getLatitude(), spot.getLongitude()));

        return response;
    }

    /**
     * Spec#88: Photo エンティティからCameraInfoを構築する
     * カメラ情報が全てnullの場合はnullを返す
     */
    private PhotoDetailResponse.CameraInfo buildCameraInfo(Photo photo) {
        boolean hasAnyCameraInfo = photo.getCameraBody() != null
                || photo.getCameraLens() != null
                || photo.getFocalLength35mm() != null
                || photo.getFValue() != null
                || photo.getShutterSpeed() != null
                || photo.getIso() != null
                || photo.getImageWidth() != null
                || photo.getImageHeight() != null;

        if (!hasAnyCameraInfo) {
            return null;
        }

        PhotoDetailResponse.CameraInfo cameraInfo = new PhotoDetailResponse.CameraInfo();
        cameraInfo.setBody(photo.getCameraBody());
        cameraInfo.setLens(photo.getCameraLens());
        cameraInfo.setFocalLength35mm(photo.getFocalLength35mm());
        cameraInfo.setFValue(photo.getFValue());
        cameraInfo.setShutterSpeed(photo.getShutterSpeed());
        cameraInfo.setIso(photo.getIso() != null ? String.valueOf(photo.getIso()) : null);
        cameraInfo.setImageWidth(photo.getImageWidth());
        cameraInfo.setImageHeight(photo.getImageHeight());

        return cameraInfo;
    }

    // ========== Spec#119: AI 予測結果の保存 ==========

    /**
     * analyzeToken に紐づく AI 予測結果を {@code photo_ai_predictions} に保存する。
     * トークンが期限切れ・不存在の場合は黙って無視する（Spec#119 4.4.1: AI 結果なし扱い）。
     * 保存後にキャッシュから当該トークンを削除する（使い切り）。
     *
     * @param photoId        既に保存済みの写真 ID
     * @param request        投稿リクエスト（analyzeToken を含む）
     * @param userCategories ユーザー選択カテゴリの実体（{@code user_diff_flag} 計算に使用）
     */
    /**
     * Spec#119 + Spec#136 §4.4.2/§4.4.3: photo_ai_predictions に AI 予測結果を保存する。
     * cache の取得・削除は {@link #createPhoto} 側で一元化し、本メソッドは引数で受け取った
     * {@link LabelMappingResult} を使うだけにする。
     */
    private void savePhotoAiPrediction(Long photoId, CreatePhotoRequest request,
                                       List<Category> userCategories, LabelMappingResult ai) {
        Set<Integer> userCategoryIds = userCategories.stream()
                .map(Category::getCategoryId)
                .collect(Collectors.toSet());
        boolean diffFlag = computeUserDiffFlag(ai.categories(), userCategoryIds);

        PhotoAiPrediction prediction = new PhotoAiPrediction();
        prediction.setPhotoId(photoId);
        prediction.setModelName(AI_MODEL_NAME);
        prediction.setPredictedCategories(serializeJson(ai.categories()));
        prediction.setPredictedWeather(ai.weather());
        prediction.setConfidence(serializeJson(ai.confidence()));
        prediction.setUserDiffFlag(diffFlag);
        prediction.setCreatedAt(LocalDateTime.now());
        photoAiPredictionRepository.save(prediction);
    }

    /**
     * Spec#135 + Spec#136 §4.4.4: リクエストの tagIds を photo_tags へ保存する。
     * aiOriginatedTagIds に含まれる tag_id は {@code assigned_by='AI'}、それ以外は 'USER'。
     *
     * <p>Spec#136: {@code suggestedTags} を引数で受け取り、AI 由来 tagId に対して
     * cache 由来の {@code ai_confidence} を付ける。cache に含まれない AI tagId は NULL のまま。
     * USER 由来は常に NULL。</p>
     */
    private void savePhotoTags(Long photoId, CreatePhotoRequest request,
                                List<TagSuggestion> suggestedTags) {
        List<Long> tagIds = request.getTagIds();
        if (tagIds == null || tagIds.isEmpty()) {
            return;
        }
        Set<Long> aiOriginated = request.getAiOriginatedTagIds() == null
                ? Set.of()
                : new HashSet<>(request.getAiOriginatedTagIds());

        List<Long> aiTagIds = new ArrayList<>();
        List<Long> userTagIds = new ArrayList<>();
        for (Long tagId : tagIds) {
            if (aiOriginated.contains(tagId)) {
                aiTagIds.add(tagId);
            } else {
                userTagIds.add(tagId);
            }
        }
        // Spec#136 §4.4.4: suggestedTags から AI tagId 用 confidence マップを作る
        Map<Long, Double> confidenceByTagId = suggestedTags.stream()
                .collect(Collectors.toMap(
                        TagSuggestion::tagId,
                        s -> s.confidence().doubleValue(),
                        (a, b) -> a));
        if (!aiTagIds.isEmpty()) {
            tagService.assignTagsToPhoto(photoId, aiTagIds, PhotoTag.ASSIGNED_BY_AI, confidenceByTagId);
        }
        if (!userTagIds.isEmpty()) {
            tagService.assignTagsToPhoto(photoId, userTagIds, PhotoTag.ASSIGNED_BY_USER, Map.of());
        }
    }

    /**
     * Spec#119 3.3: ユーザー選択カテゴリと AI 予測カテゴリの「重複ゼロ」判定。
     *
     * <ul>
     *   <li>AI 予測が空の場合: 比較対象がないので {@code false}</li>
     *   <li>AI とユーザー選択の集合に1つでも重複があれば {@code false}</li>
     *   <li>重複ゼロのときだけ {@code true}（運営の事後確認対象としてフラグ付け）</li>
     * </ul>
     */
    private boolean computeUserDiffFlag(List<Integer> aiCategories, Set<Integer> userCategoryIds) {
        if (aiCategories == null || aiCategories.isEmpty()) {
            return false;
        }
        Set<Integer> intersection = new HashSet<>(aiCategories);
        intersection.retainAll(userCategoryIds);
        return intersection.isEmpty();
    }

    private String serializeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("AI 予測結果の JSON シリアライズに失敗しました", e);
        }
    }
}
