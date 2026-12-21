package com.photlas.backend.service;

import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectTaggingRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.Tag;
import software.amazon.awssdk.services.s3.model.Tagging;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.PresignedPutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * S3サービス
 * AWS S3への画像アップロード用の署名付きURL生成とCDN URL生成を提供します。
 */
@Service
public class S3Service {

    /**
     * アップロード URL の期限。
     * Spec#162: 隔離や削除でファイルを動かすのは、この時間がたってから（{@code UploadFileTaskService}）。
     */
    static final int PRESIGNED_URL_EXPIRATION_MINUTES = 10;

    private static final String ERROR_CODE_NO_SUCH_KEY = "NoSuchKey";

    /**
     * Spec#162: S3 への1回の呼び出し（再試行も含む）にかけてよい時間。
     * S3 が遅いときに、投稿の処理が DB の接続を長く使い続けて、サイト全体が止まるのを防ぐ。
     */
    static final Duration CALL_TIMEOUT = Duration.ofSeconds(10);

    /** Spec#162: 写真の本体を扱う呼び出し（コピー・ダウンロード）にかけてよい時間。大きなファイルは時間がかかるため長くする。 */
    static final Duration FILE_CALL_TIMEOUT = Duration.ofMinutes(5);

    /** 写真アップロードの最大ファイルサイズ（50MB） */
    private static final long MAX_PHOTO_UPLOAD_SIZE = 50L * 1024 * 1024;

    /** アバター・プロフィール画像の最大ファイルサイズ（5MB） */
    private static final long MAX_AVATAR_UPLOAD_SIZE = 5L * 1024 * 1024;

    // Spec#100: S3 タグベース孤立ファイル対応
    /** タグキー: アップロード状態を表す */
    public static final String STATUS_TAG_KEY = "status";
    /** タグ値: アップロード完了済みだがメタデータ未登録（孤立ファイル候補） */
    public static final String STATUS_TAG_VALUE_PENDING = "pending";
    /** タグ値: メタデータ登録済み（保持対象） */
    public static final String STATUS_TAG_VALUE_REGISTERED = "registered";

    // Spec#124: 写真画像の Cache-Control を immutable 化
    /**
     * S3 オブジェクトに付与する Cache-Control 値。
     * フロントエンド (apiClient.ts の S3_CACHE_CONTROL_VALUE) と Lambda
     * (lambda_function.py の S3_CACHE_CONTROL_VALUE) と完全一致させる。
     * 変更時は 3 箇所同時に変えること。
     */
    public static final String S3_CACHE_CONTROL_VALUE = "public, max-age=31536000, immutable";

    /**
     * Spec#162: 「同じキーにファイルがまだないときだけ書き込む」条件（{@code If-None-Match} ヘッダーの値）。
     * アップロード URL は期限内なら何度でも使えるため、付けないと、公開されたあとで別の画像に差し替えたり、
     * 何度も上げ直して審査の料金を使わせたりできる。
     * 署名に入るので、フロントエンド (apiClient.ts の S3_IF_NONE_MATCH_VALUE) も同じ値を送る。
     */
    public static final String S3_IF_NONE_MATCH_VALUE = "*";

    // Spec#131: S3 オブジェクトメタデータのキー（"x-amz-meta-" は AWS SDK が自動付与）
    /**
     * S3 オブジェクトメタデータのキー（フロントエンド apiClient.ts の
     * S3_META_HEADER_CROP_CENTER_X / Lambda lambda_function.py の
     * S3_METADATA_KEY_CROP_CENTER_X と値を揃える。変更時は 3 箇所同時に変える）。
     */
    public static final String S3_METADATA_KEY_CROP_CENTER_X = "crop-center-x";
    public static final String S3_METADATA_KEY_CROP_CENTER_Y = "crop-center-y";
    public static final String S3_METADATA_KEY_CROP_ZOOM = "crop-zoom";

    @Value("${aws.s3.bucket-name}")
    private String bucketName;

    @Value("${aws.s3.region}")
    private String region;

    @Value("${aws.s3.cloudfront-domain}")
    private String cloudFrontDomain;

    // Spec#162: クライアントは作るのに時間がかかるため、最初に使うときに1つだけ作って使い回す
    private S3Client s3Client;
    private S3Presigner s3Presigner;

    synchronized S3Client getS3Client() {
        if (s3Client == null) {
            s3Client = S3Client.builder()
                    .region(Region.of(region))
                    .credentialsProvider(DefaultCredentialsProvider.create())
                    .overrideConfiguration(config -> config.apiCallTimeout(CALL_TIMEOUT))
                    .build();
        }
        return s3Client;
    }

    synchronized S3Presigner getS3Presigner() {
        if (s3Presigner == null) {
            s3Presigner = S3Presigner.builder()
                    .region(Region.of(region))
                    .credentialsProvider(DefaultCredentialsProvider.create())
                    .build();
        }
        return s3Presigner;
    }

    /** アプリの終了時に、使い回していたクライアントを閉じる。 */
    @PreDestroy
    synchronized void closeClients() {
        if (s3Client != null) {
            s3Client.close();
        }
        if (s3Presigner != null) {
            s3Presigner.close();
        }
    }

    /**
     * S3署名付きアップロードURLを生成する
     *
     * @param folder アップロード先フォルダ（例: "uploads", "avatars"）
     * @param userId ユーザーID
     * @param extension ファイル拡張子
     * @param contentType コンテンツタイプ
     * @return 署名付きURLとオブジェクトキーを含むレスポンス
     */
    public UploadUrlResult generatePresignedUploadUrl(String folder, Long userId, String extension, String contentType) {
        // crop 情報なしのオーバーロード（avatars 経路など）
        return generatePresignedUploadUrl(folder, userId, extension, contentType, null, null, null);
    }

    /**
     * Spec#131: crop 情報付きの presigned URL 生成。
     *
     * crop 情報（cropCenterX, cropCenterY, cropZoom）が渡された場合、S3 オブジェクトの
     * メタデータとして付与する。Lambda はこのメタデータを読んでユーザー指定範囲で
     * サムネイルを生成する。
     * crop が null の場合は既存挙動と同じ（メタデータ付与なし）。
     */
    public UploadUrlResult generatePresignedUploadUrl(
            String folder, Long userId, String extension, String contentType,
            Double cropCenterX, Double cropCenterY, Double cropZoom) {
        // オブジェクトキーを生成: folder/userId/uuid.extension
        // Spec#162: 審査の結果は小文字の拡張子のキーしか受け付けない（UploadKey）ため、小文字にそろえる
        String objectKey = String.format("%s/%d/%s.%s",
                folder, userId, UUID.randomUUID(), extension.toLowerCase(Locale.ROOT));

        PutObjectRequest putObjectRequest = buildPutObjectRequestForUpload(
                objectKey, contentType, cropCenterX, cropCenterY, cropZoom);

        PutObjectPresignRequest presignRequest = PutObjectPresignRequest.builder()
                .signatureDuration(Duration.ofMinutes(PRESIGNED_URL_EXPIRATION_MINUTES))
                .putObjectRequest(putObjectRequest)
                .build();

        PresignedPutObjectRequest presignedRequest = getS3Presigner().presignPutObject(presignRequest);
        String uploadUrl = presignedRequest.url().toString();

        return new UploadUrlResult(uploadUrl, objectKey);
    }

    /**
     * Spec#131: PutObjectRequest を組み立てる純粋関数。
     *
     * - 既存タグ (status=pending) と Cache-Control を付与
     * - crop 情報（cropCenterX/Y/Zoom）が全て非 null の場合、メタデータに含める
     * - 値域外（cropCenterX/Y は [0, 1]、cropZoom は [1, 3]）の場合はクランプ
     * - 値は %.4f でフォーマットして文字列化
     *
     * 実装本体ではなく署名段階で metadata を含めることで、フロントが PUT 時に
     * x-amz-meta-* ヘッダを送る前提が成立する（Spec#124 の Cache-Control と同じ仕組み）。
     */
    PutObjectRequest buildPutObjectRequestForUpload(
            String objectKey, String contentType,
            Double cropCenterX, Double cropCenterY, Double cropZoom) {
        PutObjectRequest.Builder builder = PutObjectRequest.builder()
                .bucket(bucketName)
                .key(objectKey)
                .contentType(contentType)
                .cacheControl(S3_CACHE_CONTROL_VALUE)
                .ifNoneMatch(S3_IF_NONE_MATCH_VALUE)
                .tagging(STATUS_TAG_KEY + "=" + STATUS_TAG_VALUE_PENDING);

        if (cropCenterX != null && cropCenterY != null && cropZoom != null) {
            double cx = clamp(cropCenterX, 0.0, 1.0);
            double cy = clamp(cropCenterY, 0.0, 1.0);
            double zoom = clamp(cropZoom, 1.0, 3.0);
            builder.metadata(java.util.Map.of(
                    S3_METADATA_KEY_CROP_CENTER_X, String.format("%.4f", cx),
                    S3_METADATA_KEY_CROP_CENTER_Y, String.format("%.4f", cy),
                    S3_METADATA_KEY_CROP_ZOOM,     String.format("%.4f", zoom)
            ));
        }

        return builder.build();
    }

    private static double clamp(double value, double min, double max) {
        return Math.max(min, Math.min(value, max));
    }

    /**
     * S3オブジェクトキーからCDN URLを生成する
     *
     * @param s3ObjectKey S3オブジェクトキー
     * @return CDN URL（CloudFrontが設定されている場合）またはS3 URL
     */
    public String generateCdnUrl(String s3ObjectKey) {
        if (s3ObjectKey == null) {
            return null;
        }

        if (cloudFrontDomain != null && !cloudFrontDomain.isEmpty()) {
            // CloudFrontドメインが設定されている場合
            return String.format("https://%s/%s", cloudFrontDomain, s3ObjectKey);
        } else {
            // CloudFrontが設定されていない場合はS3 URLを返す
            return String.format("https://%s.s3.%s.amazonaws.com/%s", bucketName, region, s3ObjectKey);
        }
    }

    /**
     * Spec#62: S3オブジェクトを削除する
     * オブジェクトが存在しない場合もエラーにならない（S3の仕様で冪等）。
     *
     * @param s3ObjectKey 削除するS3オブジェクトキー
     */
    public void deleteS3Object(String s3ObjectKey) {
        DeleteObjectRequest deleteRequest = DeleteObjectRequest.builder()
                .bucket(bucketName)
                .key(s3ObjectKey)
                .build();

        getS3Client().deleteObject(deleteRequest);
    }

    /**
     * Spec#108: S3 オブジェクトの内容をバイト配列でダウンロードする。
     *
     * <p>ユーザーデータエクスポートで写真本体を ZIP に同梱する際に使用する。
     * 1 枚あたり最大 50MB（{@link #MAX_PHOTO_UPLOAD_SIZE}）を想定するため、
     * メモリへ全体を一度に読み込んでよい（ストリーミング処理側でメモリ使用量を
     * 並列度で制御する想定、§4.3 §4.5 参照）。</p>
     *
     * @param s3ObjectKey ダウンロードする S3 オブジェクトキー
     * @return オブジェクト本体のバイト配列
     * @throws software.amazon.awssdk.services.s3.model.NoSuchKeyException 存在しないキー
     * @throws software.amazon.awssdk.core.exception.SdkException その他の S3 エラー
     */
    public byte[] downloadObjectAsBytes(String s3ObjectKey) {
        software.amazon.awssdk.services.s3.model.GetObjectRequest getRequest =
                software.amazon.awssdk.services.s3.model.GetObjectRequest.builder()
                        .bucket(bucketName)
                        .key(s3ObjectKey)
                        .overrideConfiguration(config -> config.apiCallTimeout(FILE_CALL_TIMEOUT))
                        .build();

        return getS3Client().getObjectAsBytes(getRequest).asByteArray();
    }

    /**
     * S3上にオブジェクトが存在するか確認する（HeadObject）
     *
     * @param s3ObjectKey 確認するS3オブジェクトキー
     * @return 存在する場合true
     */
    public boolean existsInS3(String s3ObjectKey) {
        try {
            getS3Client().headObject(software.amazon.awssdk.services.s3.model.HeadObjectRequest.builder()
                    .bucket(bucketName)
                    .key(s3ObjectKey)
                    .build());
            return true;
        } catch (software.amazon.awssdk.services.s3.model.NoSuchKeyException e) {
            return false;
        }
    }

    /**
     * Spec#100: S3オブジェクトのタグを更新する
     *
     * 単一のキー/値ペアでオブジェクトタギングを上書きする。
     * メタデータ登録成功時に status=registered へ更新するなどの用途で使用する。
     *
     * @param s3ObjectKey 対象 S3 オブジェクトキー
     * @param tagKey タグキー（例: "status"）
     * @param tagValue タグ値（例: "registered"）
     */
    public void updateObjectTag(String s3ObjectKey, String tagKey, String tagValue) {
        Tagging tagging = Tagging.builder()
                .tagSet(Tag.builder().key(tagKey).value(tagValue).build())
                .build();

        PutObjectTaggingRequest taggingRequest = PutObjectTaggingRequest.builder()
                .bucket(bucketName)
                .key(s3ObjectKey)
                .tagging(tagging)
                .build();

        getS3Client().putObjectTagging(taggingRequest);
    }

    /**
     * Spec#59: 元画像のS3キーからサムネイルのS3キーを導出する
     * 命名規則: uploads/1/abc.jpg → thumbnails/uploads/1/abc.webp
     *
     * Spec#100: PhotoService 等の他サービスからもサムネイルキーが必要になったため、
     * 命名規則の単一情報源として本メソッドに集約。Lambda 側 (lambda_function.py の
     * generate_thumbnail_key) と同じ規則を実装する。
     *
     * @param s3ObjectKey 元画像のS3オブジェクトキー
     * @return サムネイルのS3オブジェクトキー（拡張子は .webp）。入力が null の場合は null
     */
    public String deriveThumbnailKey(String s3ObjectKey) {
        if (s3ObjectKey == null) {
            return null;
        }
        int dotIndex = s3ObjectKey.lastIndexOf('.');
        String baseName = dotIndex > 0 ? s3ObjectKey.substring(0, dotIndex) : s3ObjectKey;
        return "thumbnails/" + baseName + ".webp";
    }

    /**
     * Spec#59: S3オブジェクトキーからサムネイルのCDN URLを生成する
     *
     * @param s3ObjectKey 元画像のS3オブジェクトキー
     * @return サムネイルのCDN URL
     */
    public String generateThumbnailCdnUrl(String s3ObjectKey) {
        String thumbnailKey = deriveThumbnailKey(s3ObjectKey);
        return thumbnailKey != null ? generateCdnUrl(thumbnailKey) : null;
    }

    /**
     * Spec#54: S3オブジェクトを別のキーに移動する（コピー＋削除）
     *
     * @param sourceKey 移動元のS3オブジェクトキー
     * @param destinationKey 移動先のS3オブジェクトキー
     */
    public void moveS3Object(String sourceKey, String destinationKey) {
        CopyObjectRequest copyRequest = CopyObjectRequest.builder()
                .sourceBucket(bucketName)
                .sourceKey(sourceKey)
                .destinationBucket(bucketName)
                .destinationKey(destinationKey)
                .overrideConfiguration(config -> config.apiCallTimeout(FILE_CALL_TIMEOUT))
                .build();

        getS3Client().copyObject(copyRequest);

        DeleteObjectRequest deleteRequest = DeleteObjectRequest.builder()
                .bucket(bucketName)
                .key(sourceKey)
                .build();

        getS3Client().deleteObject(deleteRequest);
    }

    /**
     * Spec#162: S3 オブジェクトがあれば別のキーに移動する。
     *
     * @param sourceKey 移動元のS3オブジェクトキー
     * @param destinationKey 移動先のS3オブジェクトキー
     * @return 移動したら true。移動元がなければ false
     */
    public boolean moveIfExists(String sourceKey, String destinationKey) {
        try {
            moveS3Object(sourceKey, destinationKey);
            return true;
        } catch (S3Exception e) {
            // 404 にはバケットがない場合も含まれるため、ステータスではなくエラーコードで見分ける
            if (e.awsErrorDetails() != null && ERROR_CODE_NO_SUCH_KEY.equals(e.awsErrorDetails().errorCode())) {
                return false;
            }
            throw e;
        }
    }

    /**
     * Spec#162: S3 オブジェクトを置いた時刻を返す。
     *
     * @param s3ObjectKey S3オブジェクトキー
     * @return 置いた時刻（オブジェクトがなければ空）
     */
    public Optional<Instant> findLastModified(String s3ObjectKey) {
        try {
            return Optional.of(getS3Client().headObject(HeadObjectRequest.builder()
                    .bucket(bucketName)
                    .key(s3ObjectKey)
                    .build()).lastModified());
        } catch (NoSuchKeyException e) {
            return Optional.empty();
        }
    }

    /**
     * 署名付きURL生成結果を保持するクラス
     */
    public static class UploadUrlResult {
        private final String uploadUrl;
        private final String objectKey;

        public UploadUrlResult(String uploadUrl, String objectKey) {
            this.uploadUrl = uploadUrl;
            this.objectKey = objectKey;
        }

        public String getUploadUrl() {
            return uploadUrl;
        }

        public String getObjectKey() {
            return objectKey;
        }
    }
}
