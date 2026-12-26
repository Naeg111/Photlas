package jp.photlas.auth

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withResumed
import jp.photlas.auth.core.LoginCallback
import jp.photlas.auth.core.LoginPage
import jp.photlas.auth.core.LoginPageResult
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 画面が閉じたという知らせのあとに、戻り先のリンクが届くのを待つ時間 */
private val LINK_WAIT = 500.milliseconds

/**
 * Google・LINE のログイン画面を、ブラウザの仕組みで出す。
 *
 * 画面の中身はアプリから見えないので、利用者が入れたパスワードをアプリが読むことはない。
 * ログイン専用の画面（Auth Tab）を使えない端末では、自動で Custom Tabs になる。戻り先の届き方は、次の2つがある。
 * - Auth Tab: 画面を閉じた結果として届く
 * - Custom Tabs: アプリを開くリンクとして届く
 *
 * [present] のほかは、メインスレッドで呼ぶ。
 */
internal class WebLoginPage : LoginPage {
    private class Waiting(val callback: LoginCallback) {
        val result = CompletableDeferred<LoginPageResult>()
    }

    private class Host(val activity: ComponentActivity, val launcher: ActivityResultLauncher<Intent>)

    private var host: Host? = null
    private var waiting: Waiting? = null

    /**
     * アプリの画面を作るときに、毎回呼ぶ。
     *
     * @param onUnclaimedReturn ログインの画面を出している間にアプリが閉じられ、待っている側がいないときに、戻り先の URL を渡す
     */
    fun attach(activity: ComponentActivity, onUnclaimedReturn: (String) -> Unit) {
        // 前の画面で始めたログインは、結果を渡す相手がもういない
        waiting?.result?.cancel()
        val launcher = AuthTabIntent.registerActivityResultLauncher(activity) { receive(it, onUnclaimedReturn) }
        host = Host(activity, launcher)
    }

    /** アプリの画面がなくなったときに呼ぶ */
    fun detach(activity: ComponentActivity) {
        if (host?.activity !== activity) return
        waiting?.result?.cancel()
        host = null
    }

    /** アプリを開くリンクが届いたときに呼ぶ */
    fun receiveLink(url: String) {
        val waiting = waiting ?: return
        if (waiting.callback.readAnswer(url) != null) waiting.result.complete(LoginPageResult.Returned(url))
    }

    override suspend fun present(url: String, callback: LoginCallback): LoginPageResult = withContext(Dispatchers.Main) {
        // 続けて押されても、画面は1つだけにする
        val host = host?.takeIf { waiting == null } ?: return@withContext LoginPageResult.Failed
        val current = Waiting(callback).also { waiting = it }
        try {
            open(url, callback, host)
            current.result.await()
        } catch (_: ActivityNotFoundException) {
            LoginPageResult.Failed
        } finally {
            waiting = null
        }
    }

    private fun open(url: String, callback: LoginCallback, host: Host) {
        val page = AuthTabIntent.Builder().setColorScheme(CustomTabsIntent.COLOR_SCHEME_LIGHT).build()
        // ブラウザを指定し、この URL を開けると名乗るほかのアプリに渡さない。
        // いつも使うブラウザが Custom Tabs に対応していないと null になるが、そのまま開く。ログインできなくなる人を出さないため。
        // Android 12 以上では、利用者が設定で許したアプリでなければ、null でもブラウザが開く
        page.intent.setPackage(CustomTabsClient.getPackageName(host.activity, null))
        when (callback) {
            is LoginCallback.Https -> page.launch(host.launcher, url.toUri(), callback.host, callback.path)
            LoginCallback.CustomScheme -> page.launch(host.launcher, url.toUri(), LoginCallback.CustomScheme.SCHEME)
        }
    }

    private fun receive(result: AuthTabIntent.AuthResult, onUnclaimedReturn: (String) -> Unit) {
        val url = result.resultUri?.toString()
        val waiting = waiting
        when {
            result.resultCode == AuthTabIntent.RESULT_OK && url != null ->
                if (waiting == null) onUnclaimedReturn(url) else waiting.result.complete(LoginPageResult.Returned(url))
            waiting == null -> Unit
            result.resultCode == AuthTabIntent.RESULT_CANCELED -> cancelUnlessLinkArrives(waiting)
            else -> waiting.result.complete(LoginPageResult.Failed)
        }
    }

    /**
     * Custom Tabs では、ログインを終えて戻るときも「閉じた」と知らされるので、リンクが届かないことを確かめる。
     *
     * ブラウザによっては、開いた直後に「閉じた」と知らされる。そのときは、利用者がアプリに戻ってくるまで待つ。
     *
     * リンクは、ふつうアプリの画面が戻るより先に届く。戻ってからも少し待つが、それより遅れたときは途中で閉じたとみなす。
     * 遅れて届いたリンクは画面側に渡り、「ログインを完了できませんでした」と出るので、利用者はやり直せる。
     */
    private fun cancelUnlessLinkArrives(waiting: Waiting) {
        val activity = host?.activity ?: return
        activity.lifecycleScope.launch {
            delay(LINK_WAIT)
            activity.withResumed { }
            delay(LINK_WAIT)
            waiting.result.complete(LoginPageResult.Cancelled)
        }
    }
}
