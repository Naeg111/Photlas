package jp.photlas.auth

import android.content.Intent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import jp.photlas.auth.core.ApiEndpoint
import jp.photlas.auth.core.LoginEnd
import jp.photlas.auth.core.SocialLoginProvider
import kotlinx.coroutines.launch

/**
 * 画面側（JavaScript）から、ログインの処理を呼べるようにする。
 *
 * 更新用トークンは画面側に渡さない。渡す形は `frontend/src/native/photlasAuth.ts` と合わせる。
 */
@CapacitorPlugin(name = "PhotlasAuth")
class PhotlasAuthPlugin : Plugin() {
    /** 呼び先の設定が正しいときだけ作る */
    private var services: AuthServices? = null

    override fun load() {
        // 呼び先は、画面側から受け取らず、アプリに入れた設定だけから読む
        val endpoint = config.getString("apiUrl")?.let { ApiEndpoint.create(it, allowsLocalHttp = BuildConfig.DEBUG) }
        if (endpoint == null) {
            // 開発用のビルドでは、設定の間違いにすぐ気づけるように止める。配布するアプリでは止まらない
            check(!BuildConfig.DEBUG) { "capacitor.config.ts の PhotlasAuth.apiUrl が、使えない値になっている" }
            return
        }

        services = AuthServices.getOrCreate(context, endpoint).also { services ->
            services.onSaveFailure = ::notifySaveFailure
            services.loginPage.attach(activity, onUnclaimedReturn = ::notifyLoginReturned)
        }
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        if (intent.action == Intent.ACTION_VIEW) intent.dataString?.let { services?.loginPage?.receiveLink(it) }
    }

    override fun handleOnDestroy() {
        super.handleOnDestroy()
        services?.loginPage?.detach(activity)
    }

    /**
     * 保存できなかったことを画面側に知らせる。トークンやユーザー情報は渡さない。
     *
     * 起動した直後は、画面側の準備が済んでいないことがある。受け取る相手ができるまで取っておく。
     */
    private fun notifySaveFailure() = notifyListeners("saveFailed", JSObject(), true)

    /** ログインの画面を出している間にアプリが閉じられたとき、戻り先の URL を画面側に渡し、finishLogin を呼んでもらう */
    private fun notifyLoginReturned(url: String) = notifyListeners("loginReturned", JSObject().put("url", url), true)

    @PluginMethod
    fun login(call: PluginCall) {
        val email = call.getString("email")
        val password = call.getString("password")
        if (email == null || password == null) return call.reject("email and password are required")
        run(call) { it.session.login(email, password).toJsObject() }
    }

    @PluginMethod
    fun loginWithProvider(call: PluginCall) {
        val provider = SocialLoginProvider.of(call.getString("provider"))
        val language = call.getString("language")
        if (provider == null || language == null) return call.reject("provider and language are required")
        run(call) { it.socialLogin.logIn(provider, language).toJsObject() }
    }

    /** ログインの戻り先の URL から、アプリが開かれたとき */
    @PluginMethod
    fun finishLogin(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url is required")
        run(call) { it.socialLogin.finish(url).toJsObject() }
    }

    @PluginMethod
    fun confirmLink(call: PluginCall) {
        val token = call.getString("token") ?: return call.reject("token is required")
        run(call) { it.socialLogin.confirmLink(token).toJsObject() }
    }

    @PluginMethod
    fun renew(call: PluginCall) = run(call) { it.session.renew().toJsObject() }

    @PluginMethod
    fun restore(call: PluginCall) = run(call) { it.session.restore().toJsObject() }

    @PluginMethod
    fun saveUser(call: PluginCall) {
        val userJson = call.getString("userJson") ?: return call.reject("userJson is required")
        run(call) {
            it.session.saveUser(userJson)
            JSObject()
        }
    }

    @PluginMethod
    fun logout(call: PluginCall) {
        val end = if (call.getBoolean("isExpired", false) == true) LoginEnd.EXPIRED else LoginEnd.BY_USER
        run(call) {
            it.session.logout(end)
            JSObject()
        }
    }

    private fun run(call: PluginCall, work: suspend (AuthServices) -> JSObject) {
        val services = services ?: return call.reject("apiUrl is not configured")
        services.scope.launch { call.resolve(work(services)) }
    }
}
