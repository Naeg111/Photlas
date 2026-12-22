package com.photlas.backend.service;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Spec#162: アップロード URL を発行したときに決めた、S3 のキー（{@code フォルダ/ユーザー ID/UUID.拡張子}）。
 * 決まった形でないキーを受け付けないことで、でたらめなキーを DB にためたり、
 * 審査の結果を受け取れない形のキーを保存させたりしないようにする。
 *
 * @param value   キー
 * @param isPhoto 投稿写真なら true、プロフィール画像なら false
 * @param userId  アップロードしたユーザーの ID
 */
public record UploadKey(String value, boolean isPhoto, Long userId) {

    /** 投稿写真のフォルダ */
    public static final String PHOTO_FOLDER = "uploads";
    /** プロフィール画像のフォルダ */
    public static final String PROFILE_IMAGE_FOLDER = "profile-images";

    private static final Pattern FORMAT = Pattern.compile(
            "(" + PHOTO_FOLDER + "|" + PROFILE_IMAGE_FOLDER + ")/(\\d{1,18})/"
                    + "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.(?:jpg|jpeg|png|webp|heic)");

    /**
     * キーを読み取る。
     *
     * @throws IllegalArgumentException 決まった形でない場合
     */
    public static UploadKey parse(String value) {
        Matcher matcher = FORMAT.matcher(value == null ? "" : value);
        if (!matcher.matches()) {
            throw new IllegalArgumentException("S3オブジェクトキーの形式が不正です");
        }
        return new UploadKey(value, PHOTO_FOLDER.equals(matcher.group(1)), Long.valueOf(matcher.group(2)));
    }

    /**
     * そのユーザーがアップロードしたプロフィール画像のキーかを返す。
     * 以前は、他人の写真のキーもプロフィール画像として保存できた。DB に残っているキーのファイルを動かす・消す前に
     * これを確かめ、他人のファイルに触れないようにする。
     *
     * @param value  キー
     * @param userId ユーザー ID
     */
    public static boolean isOwnProfileImage(String value, Long userId) {
        Matcher matcher = FORMAT.matcher(value);
        return matcher.matches()
                && PROFILE_IMAGE_FOLDER.equals(matcher.group(1))
                && Long.valueOf(matcher.group(2)).equals(userId);
    }

    /** DB に記録されている可能性のあるキー。隔離してファイルを移すと、頭に {@code quarantined/} が付く。 */
    public List<String> possibleKeys() {
        return List.of(value, QuarantineService.toQuarantinedKey(value));
    }
}
