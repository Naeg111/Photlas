package jp.photlas.auth.core

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** OS のログイン画面でログインする相手。[id] は API の URL で使う名前 */
enum class SocialLoginProvider(val id: String) {
    GOOGLE("google"),
    LINE("line"),
    ;

    companion object {
        fun of(id: String?): SocialLoginProvider? = entries.find { it.id == id }
    }
}

/**
 * API の呼び先。暗号化した通信（https）だけを認める。
 *
 * @property loginCallback Google・LINE のログインの戻り先。API と同じサーバーが戻すので、ここから決める
 */
class ApiEndpoint private constructor(private val baseUrl: HttpUrl, val loginCallback: LoginCallback) {
    internal fun urlFor(path: String): HttpUrl = baseUrl.newBuilder().addPathSegments("api/v1/$path").build()

    /** Google・LINE のログインを始めるページ */
    internal fun authorizationUrl(provider: SocialLoginProvider, codeChallenge: String, language: String): HttpUrl =
        urlFor("auth/oauth2/authorization/${provider.id}").newBuilder()
            // app がないと Web のログインとみなされ、アプリに戻ってこない
            .addQueryParameter("app", "1")
            .addQueryParameter("code_challenge", codeChallenge)
            .addQueryParameter("lang", language)
            .build()

    companion object {
        /**
         * 使えない URL なら null を返す。
         *
         * @param allowsLocalHttp 手元のサーバー（`http://localhost`）を認めるか。開発用のビルドだけで true にする
         */
        fun create(url: String, allowsLocalHttp: Boolean): ApiEndpoint? {
            val baseUrl = url.toHttpUrlOrNull() ?: return null
            if (baseUrl.username.isNotEmpty() || baseUrl.password.isNotEmpty()) return null
            if (baseUrl.isHttps) return ApiEndpoint(baseUrl, LoginCallback.Https(baseUrl.host, "/app/auth/callback"))

            val isLocalHttp = allowsLocalHttp && baseUrl.host == "localhost"
            return if (isLocalHttp) ApiEndpoint(baseUrl, LoginCallback.CustomScheme) else null
        }
    }
}
