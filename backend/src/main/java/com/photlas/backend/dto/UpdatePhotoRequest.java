package com.photlas.backend.dto;

import jakarta.validation.constraints.Size;

import java.util.List;

/**
 * Spec#61: 写真メタデータ更新リクエストDTO
 */
public class UpdatePhotoRequest {

    // Spec#159 ②(Q6): 更新では categories=null は「変更なし」。指定する場合は 1 件のみ。
    @Size(max = 1, message = "カテゴリーは1つのみ選択できます")
    private List<String> categories;

    /** {@code null} なら変更なし。天気を消すときは {@link #clearWeather} を使う。 */
    private Integer weather;

    /**
     * Spec#162: {@code true} なら天気を消す（{@code weather} は無視する）。
     * 投稿のときに AI が天気を埋めるため、あとから消せるようにする。
     */
    private Boolean clearWeather;

    @Size(max = 100, message = "施設名・店名は100文字以内で入力してください")
    private String placeName;

    /**
     * Spec#135 追補（編集対応）: 詳細カテゴリー（キーワード）の tagId 群。
     * {@code null} なら変更なし、空リストなら全消去、要素があればその内容へ置き換える。
     */
    @Size(max = CreatePhotoRequest.MAX_TAG_COUNT, message = "キーワードは20個以内で指定してください")
    private List<Long> tagIds;

    public List<String> getCategories() {
        return categories;
    }

    public void setCategories(List<String> categories) {
        this.categories = categories;
    }

    public List<Long> getTagIds() {
        return tagIds;
    }

    public void setTagIds(List<Long> tagIds) {
        this.tagIds = tagIds;
    }

    public Integer getWeather() {
        return weather;
    }

    public void setWeather(Integer weather) {
        this.weather = weather;
    }

    public Boolean getClearWeather() {
        return clearWeather;
    }

    public void setClearWeather(Boolean clearWeather) {
        this.clearWeather = clearWeather;
    }

    public String getPlaceName() {
        return placeName;
    }

    public void setPlaceName(String placeName) {
        this.placeName = placeName;
    }
}
