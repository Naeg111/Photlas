package jp.photlas.auth

import android.content.Context
import jp.photlas.auth.core.LoginEndHandlers
import jp.photlas.auth.core.LoginState
import jp.photlas.auth.core.StoreException

/** ほかのプラグインに見せる、ログインの状態 */
object PhotlasLogin {
    /** ログインの情報を消す直前に行う処理 */
    val endHandlers = LoginEndHandlers()

    /** 保管場所を今だけ読めないときは、[StoreException] を投げる */
    fun isLoggedIn(context: Context): Boolean =
        LoginState(createSessionStore(context), PreferencesInstallMarker(context)).isLoggedIn()
}
