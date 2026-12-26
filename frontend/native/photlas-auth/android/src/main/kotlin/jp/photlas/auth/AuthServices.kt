package jp.photlas.auth

import android.content.Context
import jp.photlas.auth.core.ApiEndpoint
import jp.photlas.auth.core.AuthApi
import jp.photlas.auth.core.AuthSession
import jp.photlas.auth.core.OkHttpSender
import jp.photlas.auth.core.SocialLogin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * ログインの処理をまとめたもの。
 *
 * Android では、アプリが動いたまま画面だけが作り直されることがある。画面ごとに作ると、それぞれが同じ更新用トークンを
 * 送って「盗まれた」とみなされるおそれがあるので、アプリの中で1つだけ作って使い回す。
 */
internal class AuthServices private constructor(context: Context, endpoint: ApiEndpoint) {
    /** 画面が作り直されても、始めた処理を最後まで行う */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    val loginPage = WebLoginPage()

    /** 保存できなかったことを知らせる相手。画面が作り直されたら、新しい画面に替える */
    var onSaveFailure: () -> Unit = {}

    /** 1つずつ動かす。端末への書き込みを待つので、メインスレッドは使わない */
    private val dispatcher = Dispatchers.IO.limitedParallelism(1)
    private val api = AuthApi(endpoint, OkHttpSender())

    val session = AuthSession(
        api = api,
        store = createSessionStore(context),
        installMarker = PreferencesInstallMarker(context),
        dispatcher = dispatcher,
        onSaveFailure = { onSaveFailure() },
        willEndLogin = PhotlasLogin.endHandlers::run,
    )

    val socialLogin = SocialLogin(
        session = session,
        endpoint = endpoint,
        api = api,
        dependencies = SocialLogin.Dependencies(createPendingLoginStore(context), loginPage, dispatcher),
    )

    companion object {
        private var shared: AuthServices? = null

        /** メインスレッドで呼ぶ */
        fun getOrCreate(context: Context, endpoint: ApiEndpoint): AuthServices =
            shared ?: AuthServices(context.applicationContext, endpoint).also { shared = it }
    }
}
