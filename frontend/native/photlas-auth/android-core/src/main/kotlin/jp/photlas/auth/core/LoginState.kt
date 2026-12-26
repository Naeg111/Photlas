package jp.photlas.auth.core

import java.util.concurrent.CopyOnWriteArrayList

/** ログインの終わり方 */
enum class LoginEnd {
    /** 自分でログアウトした、別のログインに替えた など */
    BY_USER,

    /** 更新用トークンが無効になった、メールアドレスを変えた など、利用者がログアウトを選んでいない */
    EXPIRED,
}

/**
 * ログインしているかを、保管場所から確かめる。
 *
 * 画面側の判定に頼らずに確かめたい、ほかのネイティブの処理（位置の記録）で使う。
 */
class LoginState(private val store: SecureStore<StoredSession>, private val installMarker: InstallMarker) {
    /** 保管場所を今だけ読めないときは、[StoreException] を投げる。「ログインしていない」とは区別する */
    fun isLoggedIn(): Boolean = store.load() != null && installMarker.hasMark
}

/**
 * ログインの情報を消す直前に行う処理を、ほかのプラグインから受け付ける。
 *
 * 処理が失敗しても、ログアウトを優先する。ログアウトしたつもりの人の、ログインの情報を残さないため。
 * 失敗したときの後始末は、処理を足した側が、次にアプリを開いたときなどに行う。
 */
class LoginEndHandlers {
    private val handlers = CopyOnWriteArrayList<(LoginEnd) -> Unit>()

    /** 処理は、終わるまで待つ。長くかかると、その間ログアウトも終わらない */
    fun add(handler: (LoginEnd) -> Unit) {
        handlers += handler
    }

    fun run(end: LoginEnd) = handlers.forEach { handler ->
        try {
            handler(end)
        } catch (_: Exception) {
            // 残りの処理とログアウトを続ける
        }
    }
}
