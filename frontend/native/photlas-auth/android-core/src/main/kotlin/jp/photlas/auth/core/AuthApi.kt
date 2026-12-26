package jp.photlas.auth.core

import java.io.IOException
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** ログイン関係の通信がうまくいかなかった理由 */
sealed interface AuthFailure {
    /** サーバーが断った。画面側が、Web と同じ文言を出すのに使う */
    data class Rejected(val status: Int, val body: String, val retryAfter: String?) : AuthFailure

    /** 答えが届かなかった（電波なし・時間切れなど） */
    data object Unreachable : AuthFailure

    /** 答えは届いたが、中身が決まった形ではない */
    data object UnexpectedAnswer : AuthFailure
}

/** ログイン関係の通信の結果 */
sealed interface AuthResult<out T> {
    data class Success<T>(val value: T) : AuthResult<T>

    data class Failure(val reason: AuthFailure) : AuthResult<Nothing>
}

/** うまくいったときだけ、続きをする */
internal inline fun <T, R> AuthResult<T>.then(next: (T) -> AuthResult<R>): AuthResult<R> = when (this) {
    is AuthResult.Success -> next(value)
    is AuthResult.Failure -> this
}

/** メールアドレスとパスワードのログインで受け取るもの。ユーザー情報は、項目が増えても画面側にそのまま渡す */
@Serializable
internal data class IssuedLogin(val token: String, val refreshToken: String, val user: JsonObject)

/** 通行証と更新用トークンの組 */
@Serializable
internal data class IssuedTokens(val token: String, val refreshToken: String)

/** 同じメールアドレスのアカウントがすでにあり、連携してよいかの確認が必要なこと */
@Serializable
internal data class LinkRequest(val linkConfirmationToken: String, val provider: String)

/** Google・LINE のログインで受け取るもの */
internal sealed interface SocialLoginAnswer {
    data class LoggedIn(val tokens: IssuedTokens) : SocialLoginAnswer

    data class LinkRequired(val request: LinkRequest) : SocialLoginAnswer
}

/** ログイン関係の API を呼ぶ */
class AuthApi(private val endpoint: ApiEndpoint, private val http: HttpSender) {
    internal suspend fun login(email: String, password: String): AuthResult<IssuedLogin> =
        post("auth/login", mapOf("email" to email, "password" to password) + FROM_APP, LOGIN_TIMEOUT)
            .then { toResult(parse(IssuedLogin.serializer(), it)) }

    internal suspend fun refresh(refreshToken: String): AuthResult<IssuedTokens> =
        post("auth/refresh", mapOf("refreshToken" to refreshToken), REFRESH_TIMEOUT)
            .then { toResult(parse(IssuedTokens.serializer(), it)) }

    internal suspend fun logout(refreshToken: String) {
        post("auth/logout", mapOf("refreshToken" to refreshToken), LOGOUT_TIMEOUT)
    }

    /** 使い捨てコードを、通行証と更新用トークンに取り替える */
    internal suspend fun exchange(code: String, codeVerifier: String): AuthResult<SocialLoginAnswer> =
        postSocialLogin("auth/exchange", mapOf("code" to code, "codeVerifier" to codeVerifier))

    internal suspend fun confirmLink(token: String): AuthResult<SocialLoginAnswer> =
        postSocialLogin("auth/oauth2/confirm-link", mapOf("token" to token))

    private suspend fun postSocialLogin(path: String, body: Map<String, String>): AuthResult<SocialLoginAnswer> =
        post(path, body + FROM_APP, LOGIN_TIMEOUT).then { toResult(parseSocialLogin(it)) }

    private suspend fun post(path: String, body: Map<String, String>, timeout: Duration): AuthResult<String> {
        val request = HttpRequest(endpoint.urlFor(path), Json.encodeToString(body), timeout)
        val response = try {
            http.send(request)
        } catch (_: IOException) {
            return AuthResult.Failure(AuthFailure.Unreachable)
        }
        if (response.status in SUCCESS_STATUSES) return AuthResult.Success(response.body)
        return AuthResult.Failure(AuthFailure.Rejected(response.status, response.body, response.retryAfter))
    }

    private fun parseSocialLogin(body: String): SocialLoginAnswer? =
        parse(IssuedTokens.serializer(), body)?.let(SocialLoginAnswer::LoggedIn)
            ?: parse(LinkRequest.serializer(), body)?.let(SocialLoginAnswer::LinkRequired)

    private fun <T : Any> toResult(answer: T?): AuthResult<T> =
        if (answer == null) AuthResult.Failure(AuthFailure.UnexpectedAnswer) else AuthResult.Success(answer)

    internal companion object {
        /** これがないと Web とみなされ、更新用トークンが返ってこない */
        private val FROM_APP = mapOf("clientType" to "APP")
        private val SUCCESS_STATUSES = 200..299
        private val LOGIN_TIMEOUT = 30.seconds

        /** 起動のときに待たせるので、短めにする */
        private val REFRESH_TIMEOUT = 10.seconds
        private val LOGOUT_TIMEOUT = 10.seconds
        private val answerFormat = Json { ignoreUnknownKeys = true }

        /** 決まった形でなければ null を返す */
        fun <T : Any> parse(serializer: KSerializer<T>, body: String): T? = try {
            answerFormat.decodeFromString(serializer, body)
        } catch (_: SerializationException) {
            null
        }
    }
}
