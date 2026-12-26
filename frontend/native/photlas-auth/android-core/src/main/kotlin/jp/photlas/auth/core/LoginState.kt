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

/** ログインの情報を消す直前に行う処理を、ほかのプラグインから受け付ける */
class LoginEndHandlers {
    private val handlers = CopyOnWriteArrayList<(LoginEnd) -> Unit>()

    /** 処理は、終わるまで待つ。例外を投げないこと（投げると、ログアウトが途中で止まる） */
    fun add(handler: (LoginEnd) -> Unit) {
        handlers += handler
    }

    fun run(end: LoginEnd) = handlers.forEach { it(end) }
}
