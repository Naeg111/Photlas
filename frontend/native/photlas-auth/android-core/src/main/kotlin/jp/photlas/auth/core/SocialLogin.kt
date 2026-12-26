package jp.photlas.auth.core

import java.time.Instant
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext

sealed interface SocialLoginOutcome {
    data class LoggedIn(val accessToken: String) : SocialLoginOutcome

    /** 同じメールアドレスのアカウントがすでにあり、連携してよいかの確認が必要 */
    data class LinkRequired(val confirmationToken: String, val provider: String) : SocialLoginOutcome

    /** 利用者が途中で閉じた */
    data object Cancelled : SocialLoginOutcome

    /** サーバーが、戻り先の URL にエラーコードを付けて断った（停止中・管理者など） */
    data class Refused(val code: String) : SocialLoginOutcome

    /** 最後まで終えられなかった（時間切れ・自分が始めていないログイン・画面を開けなかったなど） */
    data object Incomplete : SocialLoginOutcome

    /** ログインの画面のほうで受け取る戻り先なので、何もしなかった */
    data object Ignored : SocialLoginOutcome

    data class Failed(val reason: AuthFailure) : SocialLoginOutcome
}

/**
 * Google・LINE でのログインを受け持つ。
 *
 * 更新用トークンは [AuthSession] に渡し、画面側には返さない。
 */
class SocialLogin(
    private val session: AuthSession,
    private val endpoint: ApiEndpoint,
    private val api: AuthApi,
    private val dependencies: Dependencies,
) {
    /** @property dispatcher [AuthSession] と同じく、1つずつ動かすものを渡す */
    class Dependencies(
        val pendingStore: SecureStore<PendingLogin>,
        val loginPage: LoginPage,
        val dispatcher: CoroutineDispatcher,
        val now: () -> Instant = Instant::now,
    )

    private var isPageOpen = false

    /** ログインの画面で受け取った戻り先。同じ URL がリンクとしても届いたときに、見分けるため */
    private var urlFromPage: String? = null

    /**
     * Google・LINE でログインする。ログインの画面を開き、終わるまで待つ。
     *
     * @param language 画面の表示言語。新しく登録する人の言語の設定に使う
     */
    suspend fun logIn(provider: SocialLoginProvider, language: String): SocialLoginOutcome = confined {
        // 続けて始められても、先に始めたログインの合言葉を消さない
        if (isPageOpen) return@confined SocialLoginOutcome.Incomplete
        val pkce = Pkce()
        val pending = PendingLogin(pkce.verifier, startedAt = dependencies.now())
        val url = endpoint.authorizationUrl(provider, pkce.challenge, language).toString()

        when (val result = openPage(url, pending)) {
            is LoginPageResult.Returned -> {
                val answer = endpoint.loginCallback.readAnswer(result.url)
                if (answer == null) SocialLoginOutcome.Incomplete else complete(pending, answer)
            }
            LoginPageResult.Cancelled -> SocialLoginOutcome.Cancelled
            LoginPageResult.Failed -> SocialLoginOutcome.Incomplete
        }
    }

    /**
     * あとから届いた戻り先の URL で、ログインを終える。ログインの画面を出している間にアプリが閉じられたときに使う。
     *
     * このアプリで始めたログインでなければ受け付けない。ほかの人が作ったリンクを開かされて、
     * その人のアカウントにログインしてしまうのを防ぐため。
     */
    suspend fun finish(returnedUrl: String): SocialLoginOutcome = confined {
        if (isPageOpen || returnedUrl == urlFromPage) return@confined SocialLoginOutcome.Ignored
        // 先に URL を読む。形の崩れたリンクを開かされただけで、途中のログインを消さないため
        val answer = endpoint.loginCallback.readAnswer(returnedUrl)
        val pending = answer?.let { takeSavedPending() } ?: return@confined SocialLoginOutcome.Incomplete
        complete(pending, answer)
    }

    /** すでにあるアカウントと連携してログインする */
    suspend fun confirmLink(token: String): SocialLoginOutcome = confined { begin(api.confirmLink(token)) }

    private suspend fun confined(work: suspend () -> SocialLoginOutcome): SocialLoginOutcome =
        withContext(dependencies.dispatcher) { work() }

    private suspend fun begin(result: AuthResult<SocialLoginAnswer>): SocialLoginOutcome = when (result) {
        is AuthResult.Failure -> SocialLoginOutcome.Failed(result.reason)
        is AuthResult.Success -> when (val answer = result.value) {
            is SocialLoginAnswer.LoggedIn -> begin(answer.tokens)
            is SocialLoginAnswer.LinkRequired ->
                SocialLoginOutcome.LinkRequired(answer.request.linkConfirmationToken, answer.request.provider)
        }
    }

    private suspend fun begin(tokens: IssuedTokens): SocialLoginOutcome {
        // ユーザー情報は、画面側が取ってきて saveUser で入れる。その前にアプリが閉じられたら、次の起動でログインし直しになる
        session.begin(StoredSession(tokens.refreshToken, tokens.token, userJson = "{}"))
        return SocialLoginOutcome.LoggedIn(tokens.token)
    }

    /**
     * ログインの画面を開き、閉じるまで待つ。
     *
     * 合言葉を保管場所に書けなくても、アプリが動いている間は続けられるので、そのまま開く。
     * 待っている途中で画面が作り直されて取り消されたときは、合言葉を残す。あとから届く戻り先で、ログインを終えるため。
     */
    private suspend fun openPage(url: String, pending: PendingLogin): LoginPageResult {
        canUseStore { dependencies.pendingStore.save(pending) }
        isPageOpen = true
        val result = try {
            dependencies.loginPage.present(url, endpoint.loginCallback)
        } finally {
            isPageOpen = false
        }
        canUseStore { dependencies.pendingStore.clear() }

        if (result is LoginPageResult.Returned) urlFromPage = result.url
        return result
    }

    private suspend fun complete(pending: PendingLogin, answer: LoginCallback.Answer): SocialLoginOutcome {
        if (pending.isExpired(dependencies.now())) return SocialLoginOutcome.Incomplete

        return when (answer) {
            is LoginCallback.Answer.Code -> begin(api.exchange(answer.value, pending.codeVerifier))
            is LoginCallback.Answer.Error -> SocialLoginOutcome.Refused(answer.code)
        }
    }

    /** 保存しておいた途中のログインを取り出す。1回のログインに1回だけ使えるよう、取り出したら消す */
    private fun takeSavedPending(): PendingLogin? {
        val saved = try {
            dependencies.pendingStore.load()
        } catch (_: StoreException) {
            null
        }
        canUseStore { dependencies.pendingStore.clear() }
        return saved
    }
}
