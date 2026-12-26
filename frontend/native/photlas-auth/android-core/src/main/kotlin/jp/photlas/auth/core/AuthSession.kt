package jp.photlas.auth.core

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** ログインできたときに、画面側へ渡すもの */
data class LoginResult(val accessToken: String, val userJson: String)

/** 取り直しの結果 */
sealed interface RenewalOutcome {
    data class Renewed(val accessToken: String) : RenewalOutcome

    /** ログインが切れた。ログインし直しが必要 */
    data object Invalid : RenewalOutcome

    /** 今は取り直せない（電波なし・混雑・故障・メンテナンス）。ログインは保つ */
    data class Unavailable(val code: String?) : RenewalOutcome
}

/**
 * 起動したときに、画面側へ渡すもの。
 *
 * @property isRenewed 通行証が新しいか。false なら、前回の通行証（切れているかもしれない）
 * @property code 取り直せなかった理由のエラーコード（メンテナンス中かを見分けるのに使う）
 */
data class RestoredLogin(val accessToken: String, val userJson: String, val isRenewed: Boolean, val code: String?)

/**
 * アプリのログインを受け持つ。更新用トークンは、この中と保管場所だけで扱い、外に出さない。
 *
 * アプリの中で1つだけ作る。2つあると、それぞれが同じ更新用トークンを送り、「盗まれた」とみなされるおそれがある。
 *
 * @param dispatcher 同時に呼ばれても順番が乱れないよう、1つずつ動かすもの（`limitedParallelism(1)`）を渡す
 * @param onSaveFailure 保管場所に保存できなかったときに呼ぶ。起動してから1回だけ
 * @param willEndLogin ログインの情報を消す直前に呼ぶ
 */
class AuthSession(
    private val api: AuthApi,
    private val store: SecureStore<StoredSession>,
    private val installMarker: InstallMarker,
    private val dispatcher: CoroutineDispatcher,
    private val onSaveFailure: () -> Unit,
    private val willEndLogin: (LoginEnd) -> Unit,
) {
    /** 取り直しは、待っている側がいなくなっても最後まで行う。取り替えたトークンを受け取り損ねないため */
    private val renewalScope = CoroutineScope(SupervisorJob() + dispatcher)

    /** 保管場所から読んだ、または最後に書いた内容 */
    private var current: StoredSession? = null

    /** ログインを消したか。消し損ねた中身が保管場所に残っていても、読み直さないための目印 */
    private var hasForgottenLogin = false
    private var hasReportedSaveFailure = false
    private var ongoingRenewal: Deferred<RenewalOutcome>? = null

    /** ログイン・ログアウトのたびに増やす。待っている間に変わっていたら、届いた答えは前のログインのもの */
    private var generation = 0

    /** メールアドレスとパスワードでログインする */
    suspend fun login(email: String, password: String): AuthResult<LoginResult> = withContext(dispatcher) {
        api.login(email, password).then { issued ->
            val session = StoredSession(issued.refreshToken, issued.token, issued.user.toString())
            begin(session)
            AuthResult.Success(LoginResult(session.accessToken, session.userJson))
        }
    }

    /** 受け取ったログインを始める。前のログインが残っていれば消す */
    internal suspend fun begin(session: StoredSession) = withContext(dispatcher) {
        forget()
        // 保存できていないのに目印を付けると、消し損ねた前の人のログインを、次の起動で読み戻してしまう
        if (keep(session)) installMarker.mark()
    }

    /**
     * 通行証を取り直す。同時に何度呼ばれても、通信は1回にまとめる。
     *
     * 更新用トークンは使うたびに替わるので、2回送ると、2回目が「盗まれた」とみなされるおそれがある。
     */
    suspend fun renew(): RenewalOutcome = withContext(dispatcher) {
        val renewal = ongoingRenewal ?: startRenewal().also { ongoingRenewal = it }
        renewal.await()
    }

    /** アプリを起動したときに、前のログインの続きから始める。ログインしていなければ null を返す */
    suspend fun restore(): RestoredLogin? = withContext(dispatcher) {
        val saved = loadForThisInstallation() ?: return@withContext null

        when (val outcome = renew()) {
            is RenewalOutcome.Renewed -> RestoredLogin(outcome.accessToken, saved.userJson, isRenewed = true, code = null)
            is RenewalOutcome.Unavailable ->
                RestoredLogin(saved.accessToken, saved.userJson, isRenewed = false, code = outcome.code)
            RenewalOutcome.Invalid -> null
        }
    }

    /**
     * 次に起動したときに出すユーザー情報を保存する。
     *
     * ログインしていなければ何もしない。ログアウトと入れ違いに届いた情報で、消したログインを作り直さないため。
     */
    suspend fun saveUser(json: String) = withContext<Unit>(dispatcher) {
        if (json.encodeToByteArray().size > MAX_USER_JSON_BYTES) return@withContext
        loadCurrentOrNull()?.let { keep(it.copy(userJson = json)) }
    }

    /**
     * ログアウトする。電波がなくても、端末の中のログインは必ず消す。
     *
     * 取り直しと入れ違いになり、取り替える前の更新用トークンを送っても、サーバーは新しいほうも一緒に無効にする。
     * 保管場所を読めないときは、サーバーには知らせられず、更新用トークンは期限が来るまで残る。
     * ログイン中は [current] に入っているので、これが起きるのは、起動したときに読めなかった場合だけ。
     *
     * @param end メールアドレスの変更などで、利用者が選ばずにログアウトになるときは [LoginEnd.EXPIRED]
     */
    suspend fun logout(end: LoginEnd = LoginEnd.BY_USER) = withContext(dispatcher) {
        val refreshToken = loadCurrentOrNull()?.refreshToken
        forget(end)
        if (refreshToken != null) api.logout(refreshToken)
    }

    private fun startRenewal(): Deferred<RenewalOutcome> = renewalScope.async {
        val outcome = renewOnce()
        if (ongoingRenewal === coroutineContext.job) ongoingRenewal = null
        outcome
    }

    private suspend fun renewOnce(): RenewalOutcome {
        val startedGeneration = generation
        val session = try {
            loadCurrent() ?: return RenewalOutcome.Invalid
        } catch (_: StoreException) {
            return RenewalOutcome.Unavailable(code = null)
        }

        val result = api.refresh(session.refreshToken)
        // 待っている間にログアウトしていたら、届いたトークンでログインを復活させない。
        // 別の人がログインしていても、その人の通行証は渡さない（前の人のユーザー情報と組み合わさるのを防ぐ）
        if (generation != startedGeneration) return RenewalOutcome.Invalid

        return when (result) {
            is AuthResult.Success -> finishRenewal(result.value, session.userJson)
            is AuthResult.Failure -> handleRenewalFailure(result.reason)
        }
    }

    private fun finishRenewal(tokens: IssuedTokens, userJson: String): RenewalOutcome {
        // 待っている間に saveUser で変わっていれば、新しいほうを残す
        keep(StoredSession(tokens.refreshToken, tokens.token, current?.userJson ?: userJson))
        return RenewalOutcome.Renewed(tokens.token)
    }

    private fun handleRenewalFailure(reason: AuthFailure): RenewalOutcome {
        if (reason !is AuthFailure.Rejected) return RenewalOutcome.Unavailable(code = null)

        val code = AuthApi.parse(ErrorBody.serializer(), reason.body)?.code
        // 専用のコードがない 401 は、途中の機器などが返したものかもしれないので、ログインを保つ
        if (reason.status != UNAUTHORIZED || code != REFRESH_TOKEN_INVALID) return RenewalOutcome.Unavailable(code)
        forget(LoginEnd.EXPIRED)
        return RenewalOutcome.Invalid
    }

    /** 保管場所を読めなければ [StoreException] を投げる */
    private fun loadCurrent(): StoredSession? {
        if (current == null && !hasForgottenLogin) current = store.load()
        return current
    }

    private fun loadCurrentOrNull(): StoredSession? = try {
        loadCurrent()
    } catch (_: StoreException) {
        null
    }

    /** 保存できたかを返す。保存できなくても、アプリを閉じるまでは使える。次に起動したときは、ログインし直しになる */
    private fun keep(session: StoredSession): Boolean {
        current = session
        val isSaved = canUseStore { store.save(session) }
        if (!isSaved) reportSaveFailure()
        return isSaved
    }

    /** 保管場所が壊れていると続けて失敗するので、知らせるのは起動してから1回だけにする */
    private fun reportSaveFailure() {
        if (hasReportedSaveFailure) return
        hasReportedSaveFailure = true
        onSaveFailure()
    }

    /**
     * 保管場所からも消せたかを返す。
     *
     * 消せなければ目印を外し、次に起動したときに、もう一度消す。
     */
    private fun forget(end: LoginEnd = LoginEnd.BY_USER): Boolean {
        willEndLogin(end)
        generation += 1
        ongoingRenewal = null
        current = null
        hasForgottenLogin = true
        val isCleared = canUseStore { store.clear() }
        if (!isCleared) installMarker.unmark()
        return isCleared
    }

    /** 保存されているログインを読む。目印がなければ、残っているログインを消して null を返す */
    private fun loadForThisInstallation(): StoredSession? {
        // 先に保管場所を読む。読めない状態で目印だけを見ると、読めないだけなのに消してしまう
        val saved = try {
            loadCurrent()
        } catch (_: StoreException) {
            return null
        }
        if (installMarker.hasMark) return saved
        if (forget()) installMarker.mark()
        return null
    }

    internal companion object {
        const val MAX_USER_JSON_BYTES = 10_000
        private const val REFRESH_TOKEN_INVALID = "REFRESH_TOKEN_INVALID"
        private const val UNAUTHORIZED = 401
    }
}

@Serializable
private data class ErrorBody(val code: String? = null)
