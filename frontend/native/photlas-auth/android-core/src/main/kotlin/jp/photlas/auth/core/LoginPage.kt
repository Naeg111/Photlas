package jp.photlas.auth.core

/** OS のログイン画面を閉じたときの結果 */
sealed interface LoginPageResult {
    /** ログインを終えて、戻り先の URL で返ってきた */
    data class Returned(val url: String) : LoginPageResult

    /** 利用者が途中で閉じた */
    data object Cancelled : LoginPageResult

    /** 画面を開けなかった */
    data object Failed : LoginPageResult
}

/** Google・LINE のログインに使う、ブラウザの画面（Android では Auth Tab か Custom Tabs） */
interface LoginPage {
    suspend fun present(url: String, callback: LoginCallback): LoginPageResult
}
