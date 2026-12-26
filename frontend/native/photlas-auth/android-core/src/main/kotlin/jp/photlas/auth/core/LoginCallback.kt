package jp.photlas.auth.core

import java.net.URI
import java.net.URISyntaxException

/** Google・LINE のログインのあとに、サーバーがアプリへ戻すときの URL */
sealed interface LoginCallback {
    /** 本物のアプリだけが受け取れる URL */
    data class Https(val host: String, val path: String) : LoginCallback

    /** `photlas://app/auth/callback`。ほかのアプリも名乗れるので、手元のサーバーで試す開発用のビルドでだけ使う */
    data object CustomScheme : LoginCallback {
        const val SCHEME = "photlas"
    }

    /** 戻り先の URL に付いてくるもの */
    sealed interface Answer {
        /** 通行証に取り替えられる使い捨てコード */
        data class Code(val value: String) : Answer

        data class Error(val code: String) : Answer
    }

    /** 戻り先の URL を読む。違う場所の URL や、形の崩れた URL なら null を返す */
    fun readAnswer(url: String): Answer? {
        val uri = parse(url)?.takeIf(::isPlaceOf) ?: return null
        val (name, value) = ANSWER_PATTERN.matchEntire(uri.rawQuery.orEmpty())?.destructured ?: return null
        return if (name == "code") Answer.Code(value) else Answer.Error(value)
    }

    private fun isPlaceOf(uri: URI): Boolean {
        if (uri.port != -1 || uri.rawUserInfo != null) return false
        return when (this) {
            is Https -> uri.scheme == "https" && uri.host == host && uri.rawPath == path
            CustomScheme -> uri.scheme == CustomScheme.SCHEME && uri.host == "app" && uri.rawPath == "/auth/callback"
        }
    }

    private fun parse(url: String): URI? = try {
        URI(url)
    } catch (_: URISyntaxException) {
        null
    }

    private companion object {
        /** 付いてくるのは、どちらか1つだけ。値は、サーバーが作る URL に使える文字だけの形 */
        val ANSWER_PATTERN = Regex("(code|error)=([A-Za-z0-9._~-]+)")
    }
}
