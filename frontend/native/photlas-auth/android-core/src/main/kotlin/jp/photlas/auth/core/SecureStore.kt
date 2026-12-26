package jp.photlas.auth.core

import kotlinx.serialization.Serializable

/**
 * 端末に保存するログインの情報。
 *
 * 項目を足す・変えるときは、前の版が保存した形も読めるようにする。読めないと、アプリを更新した人が全員ログアウトになる。
 *
 * @property refreshToken 更新用トークン。画面側（JavaScript）には渡さない
 * @property accessToken 最後に受け取った通行証。起動したときに電波がなくても、ログインした状態で始められるように残す
 * @property userJson 画面側が使うユーザー情報（JSON）
 */
@Serializable
data class StoredSession(val refreshToken: String, val accessToken: String, val userJson: String)

/** 秘密の値の保管場所。使えない状態（鍵が壊れているなど）なら [StoreException] を投げる */
interface SecureStore<T> {
    /** 保存されていなければ null を返す */
    fun load(): T?

    fun save(value: T)

    fun clear()
}

/** 保管場所を使えなかったこと */
class StoreException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** 失敗してもログインは続けられるので、保管場所を使えたかだけを返す */
internal fun canUseStore(work: () -> Unit): Boolean = try {
    work()
    true
} catch (_: StoreException) {
    false
}

/**
 * このアプリを入れてから、一度でも起動したかの目印。
 *
 * 目印がなければ、前のログインが残っていても使わずに消す。
 */
interface InstallMarker {
    val hasMark: Boolean

    fun mark()

    /** 目印を外す。次に起動したときに、残っているログインが消える */
    fun unmark()
}
