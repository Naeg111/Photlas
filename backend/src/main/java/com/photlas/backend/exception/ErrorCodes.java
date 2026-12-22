package com.photlas.backend.exception;

/**
 * Spec#93: API エラーレスポンスの {@code code} に入れるエラーコード。
 *
 * <p>バックエンドはエラーコードを返し、フロントエンドが {@code errors.<code>} の翻訳キーで
 * 表示言語に合わせた文言を出す（Spec#93 2.3 方式 B）。{@code message} はログ・互換のために
 * 日本語のまま残すが、画面には出さない。
 *
 * <p>コードは英大文字とアンダースコアだけ（{@code [A-Z][A-Z_]*}）にする。フロントは {@code errors.<code>} を
 * i18next のキーにするため、{@code .} や {@code :} を含むとキーの区切りと解釈されてしまう。
 * 定数名と値は同じにする（{@code ErrorCodesTranslationTest} で確かめている）。
 */
public final class ErrorCodes {

    private ErrorCodes() {
    }

    // ---- 汎用（フロントは画面ごとの汎用文言で表示する） ----
    /** 入力チェックエラー（詳細は errors[] のフィールド別メッセージ） */
    public static final String VALIDATION_ERROR = "VALIDATION_ERROR";
    /** 個別のコードを持たない 4xx（Spring MVC 標準の例外を含む） */
    public static final String BAD_REQUEST = "BAD_REQUEST";
    /** 想定外のサーバーエラー */
    public static final String INTERNAL_ERROR = "INTERNAL_ERROR";

    // ---- 401 / 403 ----
    public static final String INVALID_CREDENTIALS = "INVALID_CREDENTIALS";
    public static final String ACCOUNT_SUSPENDED = "ACCOUNT_SUSPENDED";
    public static final String FORBIDDEN = "FORBIDDEN";
    public static final String ACCESS_DENIED = "ACCESS_DENIED";
    public static final String EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED";
    /** Spec#163: 通行証（JWT）が切れた・無効。アプリはこのときだけ取り直す（errors.* の翻訳は持たない） */
    public static final String ACCESS_TOKEN_INVALID = "ACCESS_TOKEN_INVALID";
    /** Spec#163: 更新用トークンが無効。アプリはログアウトする（errors.* の翻訳は持たない） */
    public static final String REFRESH_TOKEN_INVALID = "REFRESH_TOKEN_INVALID";
    /** Spec#163: 管理者はアプリでログインできない。アプリの画面が専用の文言で表示する（errors.* の翻訳は持たない） */
    public static final String ADMIN_APP_LOGIN_NOT_ALLOWED = "ADMIN_APP_LOGIN_NOT_ALLOWED";
    /** Spec#163: SNS ログインの使い捨てコードが無効（期限切れ・使用済み・始めたアプリと違う）。 */
    public static final String EXCHANGE_CODE_INVALID = "EXCHANGE_CODE_INVALID";
    /** Spec#163: Sign in with Apple の本人確認ができない。 */
    public static final String APPLE_LOGIN_FAILED = "APPLE_LOGIN_FAILED";

    // ---- 404 ----
    public static final String USER_NOT_FOUND = "USER_NOT_FOUND";
    public static final String PHOTO_NOT_FOUND = "PHOTO_NOT_FOUND";
    public static final String SPOT_NOT_FOUND = "SPOT_NOT_FOUND";
    public static final String FAVORITE_NOT_FOUND = "FAVORITE_NOT_FOUND";
    public static final String CATEGORY_NOT_FOUND = "CATEGORY_NOT_FOUND";

    // ---- 409 ----
    public static final String EMAIL_ALREADY_IN_USE = "EMAIL_ALREADY_IN_USE";
    public static final String EMAIL_PENDING_DELETION = "EMAIL_PENDING_DELETION";
    public static final String ALREADY_REPORTED = "ALREADY_REPORTED";
    public static final String ALREADY_FAVORITED = "ALREADY_FAVORITED";
    public static final String PASSWORD_ALREADY_SET = "PASSWORD_ALREADY_SET";
    /** フロントはアカウント設定の settings.* の専用文言で表示する（errors.* の翻訳は持たない） */
    public static final String EXPORT_IN_PROGRESS = "EXPORT_IN_PROGRESS";
    /**
     * Spec#162: 同じファイルで、自分の写真がすでに投稿されている（本文に {@code photoId} が付く）。
     * 投稿画面は「完了」として扱うため、errors.* の翻訳は持たない
     */
    public static final String PHOTO_ALREADY_POSTED = "PHOTO_ALREADY_POSTED";

    // ---- 429 ----
    /** 1分あたりのレート制限（{@code RateLimitFilter} の応答と同じコード。errors.* の翻訳は持たない） */
    public static final String RATE_LIMIT_EXCEEDED = "RATE_LIMIT_EXCEEDED";
    /** フロントはアカウント設定の settings.* の専用文言（次に使える日時入り）で表示する（errors.* の翻訳は持たない） */
    public static final String EXPORT_RATE_LIMITED = "EXPORT_RATE_LIMITED";
    /** Spec#162: 24時間の上限。投稿画面は、どれも同じ専用の文言（上限の数と待ち時間入り）で表示する（errors.* の翻訳は持たない） */
    public static final String POST_QUOTA_EXCEEDED = "POST_QUOTA_EXCEEDED";
    public static final String ANALYZE_QUOTA_EXCEEDED = "ANALYZE_QUOTA_EXCEEDED";
    public static final String UPLOAD_URL_QUOTA_EXCEEDED = "UPLOAD_URL_QUOTA_EXCEEDED";

    /**
     * Spec#162: プロフィール画像の変更（24時間で1回）か、そのアップロード URL の発行（24時間で5回）の上限。
     * 画面はどちらも同じ専用の文言（待ち時間入り）で表示する（errors.* の翻訳は持たない）
     */
    public static final String PROFILE_IMAGE_CHANGE_LIMITED = "PROFILE_IMAGE_CHANGE_LIMITED";
    /** Spec#163: 初回パスワード設定の確認コードを送れる回数（24時間で10回）の上限 */
    public static final String PASSWORD_CODE_QUOTA_EXCEEDED = "PASSWORD_CODE_QUOTA_EXCEEDED";

    // ---- 503 ----
    /**
     * Spec#162: 同じ人のほかの処理が終わるのを待ちきれなかった（少し待てばやり直せる）。
     * 投稿画面は、ほかの失敗と同じ文言で表示する（errors.* の翻訳は持たない）
     */
    public static final String TEMPORARILY_BUSY = "TEMPORARILY_BUSY";

    // ---- 400（個別） ----
    public static final String EMAIL_REQUIRED = "EMAIL_REQUIRED";
    public static final String SELF_REPORT = "SELF_REPORT";
    /**
     * お気に入り登録・通報の対象の写真が公開中でない（審査中・隔離中・削除済みなど）。
     * 撮影場所の指摘は「撮影場所の指摘ができます」と操作に合わせた文言を出すため、
     * 別のコード {@link #SUGGESTION_PHOTO_NOT_PUBLIC} を使う。
     */
    public static final String PHOTO_NOT_PUBLIC = "PHOTO_NOT_PUBLIC";
    /** メール認証・パスワード再設定・メール変更確定・連携確認・撮影場所レビューのトークンが無効または期限切れ */
    public static final String INVALID_TOKEN = "INVALID_TOKEN";
    /** Spec#163: 初回パスワード設定の確認コードが無効（違う・期限切れ・使用済み・間違えすぎ） */
    public static final String PASSWORD_CODE_INVALID = "PASSWORD_CODE_INVALID";
    /** 連携確認のトークンが使用済み */
    public static final String TOKEN_ALREADY_USED = "TOKEN_ALREADY_USED";
    /** トークン処理中に対象の利用者が退会済みだった */
    public static final String ACCOUNT_DELETED = "ACCOUNT_DELETED";
    public static final String EMAIL_ALREADY_VERIFIED = "EMAIL_ALREADY_VERIFIED";
    public static final String SAME_EMAIL = "SAME_EMAIL";
    public static final String UNSUPPORTED_FILE_TYPE = "UNSUPPORTED_FILE_TYPE";
    /** Spec#162: 投稿しようとしたファイルが S3 にない。投稿画面はアップロードからやり直す（errors.* の翻訳は持たない） */
    public static final String UPLOAD_NOT_FOUND = "UPLOAD_NOT_FOUND";
    /**
     * Spec#162: アップロードしたファイルが、保存する前に審査で隔離された。
     * 投稿とプロフィール画像で文言が違うため、画面ごとの専用の文言で表示する（errors.* の翻訳は持たない）
     */
    public static final String UPLOAD_QUARANTINED = "UPLOAD_QUARANTINED";

    // ---- 撮影場所の指摘（400） ----
    public static final String SUGGESTION_DAILY_LIMIT = "SUGGESTION_DAILY_LIMIT";
    public static final String SUGGESTION_PHOTO_NOT_PUBLIC = "SUGGESTION_PHOTO_NOT_PUBLIC";
    public static final String SUGGESTION_OWN_PHOTO = "SUGGESTION_OWN_PHOTO";
    public static final String SUGGESTION_ALREADY_SENT = "SUGGESTION_ALREADY_SENT";
    public static final String SUGGESTION_TOO_CLOSE = "SUGGESTION_TOO_CLOSE";
    public static final String SUGGESTION_TOO_FAR = "SUGGESTION_TOO_FAR";
    public static final String SUGGESTION_ALREADY_RESOLVED = "SUGGESTION_ALREADY_RESOLVED";
    public static final String PHOTO_UNDER_REVIEW = "PHOTO_UNDER_REVIEW";
    public static final String PHOTO_DELETED = "PHOTO_DELETED";
}
