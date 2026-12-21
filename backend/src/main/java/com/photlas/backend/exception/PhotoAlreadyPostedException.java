package com.photlas.backend.exception;

/**
 * Spec#162: 同じファイルで、自分の写真がすでに投稿されているときに投げる例外。
 * 投稿は済んだのに通信が切れて画面に「失敗」と出た写真を、送り直したときに起きる。
 */
public class PhotoAlreadyPostedException extends RuntimeException {

    private final Long photoId;

    public PhotoAlreadyPostedException(Long photoId) {
        super("この写真はすでに投稿されています");
        this.photoId = photoId;
    }

    public Long getPhotoId() {
        return photoId;
    }
}
