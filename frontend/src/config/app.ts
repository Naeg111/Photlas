/**
 * アプリケーション設定
 * Spec#25: SplashScreen関連の定数
 */

/**
 * Spec#163: App Store の Photlas のページ。「アップデートしてください」の画面のボタンで開く。
 * App Store の ID は、App Store Connect にアプリを登録すると決まる。決まるまではボタンを出さない
 * （1.0.0 に上げるときに空のままなら、iosProject.test.ts が失敗する）。
 */
export const APP_STORE_URL: string | null = null

/**
 * Spec#163: Google Play の Photlas のページ。使い方は APP_STORE_URL と同じ。
 * アプリを登録すると開けるようになる（1.0.0 に上げるときに空のままなら、androidProject.test.ts が失敗する）。
 */
export const GOOGLE_PLAY_URL: string | null = null

/** SplashScreen表示時間（ミリ秒）＝最低表示時間 */
export const SPLASH_SCREEN_DURATION_MS = 2000

/**
 * Spec#156: スプラッシュ裏の初回ピン取得を待つ上限（ミリ秒）。
 * スプラッシュはピン取得完了まで待つが、取得が遅い/固まった場合でもこの時間で
 * 「ピン待ち」を打ち切ってスプラッシュを解除する（地図ロード完了は別途必須）。
 * 結果としてスプラッシュ表示は最短 SPLASH_SCREEN_DURATION_MS 〜最長この値になる。
 */
export const INITIAL_SPOTS_SPLASH_TIMEOUT_MS = 10000

/**
 * Spec#163: アプリの起動で、地図の読み込みが終わらないときに「通信できませんでした」を出すまでの時間（ミリ秒）。
 * INITIAL_SPOTS_SPLASH_TIMEOUT_MS より長くする。この時点でスプラッシュが残っていれば、理由は地図だけになる。
 */
export const MAP_LOAD_NOTICE_DELAY_MS = 15000

/**
 * Spec#144: OAuth ログイン操作が「今」完了したことを示す sessionStorage フラグのキー。
 *
 * <p>OAuthCallbackPage がログイン完了時にセットし、App.tsx（MainContent）の
 * /users/me チェックが読んで消費する。受動的な起動（再訪）と「OAuth ログイン操作直後」を
 * 区別し、後者でのみ「ログインしました」トーストを出すために使う。
 * sessionStorage は同一タブのページセッションが続く限り保持され、iOS PWA の
 * viewport-bounce 再読み込みをまたいでも残る。 */
export const OAUTH_LOGIN_TOAST_FLAG_KEY = 'photlas_oauth_login_just_completed'
