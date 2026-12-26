package com.photlas.backend.entity;

import jakarta.persistence.*;
import org.hibernate.annotations.DynamicUpdate;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * 写真エンティティ
 * ユーザーが投稿した写真の情報を表します。
 * 撮影スポット、カテゴリ、撮影情報などを含みます。
 *
 * <p>Spec#162: 変えた列だけを更新する（{@code @DynamicUpdate}）。すべての列を書くと、投稿者が写真を編集・削除して
 * いるあいだに、審査の結果や隔離のファイルの移動で変わった状態・キーを、読んだときの古い値に戻してしまうため。</p>
 */
@Entity
@DynamicUpdate
@Table(name = "photos", indexes = {
    @Index(name = "idx_photos_spot_id", columnList = "spot_id"),
    @Index(name = "idx_photos_user_id", columnList = "user_id"),
    @Index(name = "idx_photos_created_at", columnList = "created_at"),
    @Index(name = "idx_photos_user_id_created_at", columnList = "user_id, created_at")
})
public class Photo {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "photo_id")
    private Long photoId;

    @Column(name = "spot_id", nullable = false)
    private Long spotId;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "s3_object_key", nullable = false, unique = true, length = 255)
    private String s3ObjectKey;

    @Column(name = "place_name", length = 100)
    private String placeName;

    @Column(name = "shot_at")
    private LocalDateTime shotAt;

    /**
     * Spec#161: shot_at に入っている時刻の UTC オフセット（分。例: +09:00 なら 540）。
     * shot_at からこの値を引くと、撮影した瞬間の UTC になる。オフセットが分からない写真は null。
     */
    @Column(name = "shot_at_offset_minutes")
    private Integer shotAtOffsetMinutes;

    /** Spec#161: オフセットの出どころ（CodeConstants.SHOT_AT_OFFSET_SOURCE_*）。 */
    @Column(name = "shot_at_offset_source")
    private Integer shotAtOffsetSource;

    @Column(name = "weather")
    private Integer weather;

    @Column(name = "time_of_day")
    private Integer timeOfDay;

    @Column(name = "latitude", precision = 9, scale = 6)
    private BigDecimal latitude;

    @Column(name = "longitude", precision = 9, scale = 6)
    private BigDecimal longitude;

    @Column(name = "device_type")
    private Integer deviceType;

    @Column(name = "camera_body", length = 100)
    private String cameraBody;

    @Column(name = "camera_lens", length = 100)
    private String cameraLens;

    @Column(name = "focal_length_35mm")
    private Integer focalLength35mm;

    @Column(name = "f_value", length = 20)
    private String fValue;

    @Column(name = "shutter_speed", length = 20)
    private String shutterSpeed;

    @Column(name = "iso")
    private Integer iso;

    @Column(name = "image_width")
    private Integer imageWidth;

    @Column(name = "image_height")
    private Integer imageHeight;

    @Column(name = "crop_center_x")
    private Double cropCenterX;

    @Column(name = "crop_center_y")
    private Double cropCenterY;

    @Column(name = "crop_zoom")
    private Double cropZoom;

    @Column(name = "moderation_status", nullable = false)
    private Integer moderationStatus = 1001;

    /** Spec#162: AI の審査の結果で公開になったか（管理者の承認なら false）。公開でない写真では意味を持たない。 */
    @Column(name = "published_by_ai", nullable = false)
    private boolean publishedByAi = false;

    /**
     * Spec#165: 撮影場所の出どころ（CodeConstants.LOCATION_SOURCE_*）。
     * 投稿したあとに、撮影場所の指摘を受け入れて場所が変わっても、変えない。
     */
    @Column(name = "location_source", nullable = false)
    private Integer locationSource = CodeConstants.LOCATION_SOURCE_MANUAL;

    /** Spec#165: 照合で決めた場所の信頼度（CodeConstants.LOCATION_CONFIDENCE_*）。照合していない写真は null。 */
    @Column(name = "location_confidence")
    private Integer locationConfidence;

    /**
     * Spec#146: 撮影場所が写真の EXIF GPS 由来かどうか。locationSource が EXIF の GPS のときだけ true。
     * 指摘の距離の上限は、照合の写真にも付けるため、この値ではなく locationSource で決める（Spec#165）。
     */
    @Column(name = "location_from_exif", nullable = false)
    private Boolean locationFromExif = false;

    /**
     * Spec#125: LQIP（低品質プレースホルダー）の data URL 形式（data:image/webp;base64,...）。
     * サムネイル Lambda がコールバックで書き込む。NULL の場合はフロントが従来挙動にフォールバック。
     */
    @Column(name = "lqip_data_url", columnDefinition = "TEXT")
    private String lqipDataUrl;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    @ManyToMany
    @JoinTable(
        name = "photo_categories",
        joinColumns = @JoinColumn(name = "photo_id"),
        inverseJoinColumns = @JoinColumn(name = "category_id")
    )
    private List<Category> categories = new ArrayList<>();

    @PrePersist
    protected void onCreate() {
        createdAt = LocalDateTime.now();
        updatedAt = LocalDateTime.now();
    }

    @PreUpdate
    protected void onUpdate() {
        updatedAt = LocalDateTime.now();
    }

    // Getters and Setters
    public Long getPhotoId() {
        return photoId;
    }

    public void setPhotoId(Long photoId) {
        this.photoId = photoId;
    }

    public Long getSpotId() {
        return spotId;
    }

    public void setSpotId(Long spotId) {
        this.spotId = spotId;
    }

    public Long getUserId() {
        return userId;
    }

    public void setUserId(Long userId) {
        this.userId = userId;
    }

    public String getS3ObjectKey() {
        return s3ObjectKey;
    }

    public void setS3ObjectKey(String s3ObjectKey) {
        this.s3ObjectKey = s3ObjectKey;
    }

    public String getPlaceName() {
        return placeName;
    }

    public void setPlaceName(String placeName) {
        this.placeName = placeName;
    }

    public LocalDateTime getShotAt() {
        return shotAt;
    }

    public void setShotAt(LocalDateTime shotAt) {
        this.shotAt = shotAt;
    }

    public Integer getShotAtOffsetMinutes() {
        return shotAtOffsetMinutes;
    }

    public void setShotAtOffsetMinutes(Integer shotAtOffsetMinutes) {
        this.shotAtOffsetMinutes = shotAtOffsetMinutes;
    }

    public Integer getShotAtOffsetSource() {
        return shotAtOffsetSource;
    }

    public void setShotAtOffsetSource(Integer shotAtOffsetSource) {
        this.shotAtOffsetSource = shotAtOffsetSource;
    }

    public Integer getWeather() {
        return weather;
    }

    public void setWeather(Integer weather) {
        this.weather = weather;
    }

    public Integer getTimeOfDay() {
        return timeOfDay;
    }

    public void setTimeOfDay(Integer timeOfDay) {
        this.timeOfDay = timeOfDay;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public LocalDateTime getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(LocalDateTime updatedAt) {
        this.updatedAt = updatedAt;
    }

    public BigDecimal getLatitude() {
        return latitude;
    }

    public void setLatitude(BigDecimal latitude) {
        this.latitude = latitude;
    }

    public BigDecimal getLongitude() {
        return longitude;
    }

    public void setLongitude(BigDecimal longitude) {
        this.longitude = longitude;
    }

    public Integer getDeviceType() {
        return deviceType;
    }

    public void setDeviceType(Integer deviceType) {
        this.deviceType = deviceType;
    }

    public String getCameraBody() {
        return cameraBody;
    }

    public void setCameraBody(String cameraBody) {
        this.cameraBody = cameraBody;
    }

    public String getCameraLens() {
        return cameraLens;
    }

    public void setCameraLens(String cameraLens) {
        this.cameraLens = cameraLens;
    }

    public Integer getFocalLength35mm() {
        return focalLength35mm;
    }

    public void setFocalLength35mm(Integer focalLength35mm) {
        this.focalLength35mm = focalLength35mm;
    }

    public String getFValue() {
        return fValue;
    }

    public void setFValue(String fValue) {
        this.fValue = fValue;
    }

    public String getShutterSpeed() {
        return shutterSpeed;
    }

    public void setShutterSpeed(String shutterSpeed) {
        this.shutterSpeed = shutterSpeed;
    }

    public Integer getIso() {
        return iso;
    }

    public void setIso(Integer iso) {
        this.iso = iso;
    }

    public Integer getImageWidth() {
        return imageWidth;
    }

    public void setImageWidth(Integer imageWidth) {
        this.imageWidth = imageWidth;
    }

    public Integer getImageHeight() {
        return imageHeight;
    }

    public void setImageHeight(Integer imageHeight) {
        this.imageHeight = imageHeight;
    }

    public Double getCropCenterX() {
        return cropCenterX;
    }

    public void setCropCenterX(Double cropCenterX) {
        this.cropCenterX = cropCenterX;
    }

    public Double getCropCenterY() {
        return cropCenterY;
    }

    public void setCropCenterY(Double cropCenterY) {
        this.cropCenterY = cropCenterY;
    }

    public Double getCropZoom() {
        return cropZoom;
    }

    public void setCropZoom(Double cropZoom) {
        this.cropZoom = cropZoom;
    }

    public Integer getModerationStatus() {
        return moderationStatus;
    }

    public void setModerationStatus(Integer moderationStatus) {
        this.moderationStatus = moderationStatus;
    }

    public boolean isPublishedByAi() {
        return publishedByAi;
    }

    public void setPublishedByAi(boolean publishedByAi) {
        this.publishedByAi = publishedByAi;
    }

    public String getLqipDataUrl() {
        return lqipDataUrl;
    }

    public void setLqipDataUrl(String lqipDataUrl) {
        this.lqipDataUrl = lqipDataUrl;
    }

    public Integer getLocationSource() {
        return locationSource;
    }

    public void setLocationSource(Integer locationSource) {
        this.locationSource = locationSource;
    }

    public Integer getLocationConfidence() {
        return locationConfidence;
    }

    public void setLocationConfidence(Integer locationConfidence) {
        this.locationConfidence = locationConfidence;
    }

    public Boolean getLocationFromExif() {
        return locationFromExif;
    }

    public void setLocationFromExif(Boolean locationFromExif) {
        this.locationFromExif = locationFromExif;
    }

    public List<Category> getCategories() {
        return categories;
    }

    public void setCategories(List<Category> categories) {
        this.categories = categories;
    }

}
