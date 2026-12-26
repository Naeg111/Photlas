package jp.photlas.recording

import android.content.Context
import android.content.Intent
import android.net.Uri
import com.getcapacitor.FileUtils
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import jp.photlas.auth.PhotlasLogin
import jp.photlas.auth.core.StoreException
import jp.photlas.recording.core.TrackStoreException
import jp.photlas.recording.core.matching.MatchStep
import jp.photlas.recording.core.matching.PhotoMatcher
import jp.photlas.recording.core.matching.PickedPhoto
import jp.photlas.recording.core.matching.PickedPhotos
import jp.photlas.recording.core.matching.UnknownIdException

/**
 * 投稿する写真の選択と、撮影場所の推定（Spec#165）の、画面側からの呼び出し。
 *
 * 画面側からは、ネイティブ側で出した番号だけを受け取る。時刻やファイルの場所は受け取らない。
 *
 * @param localUrl 画面側から、端末のファイルを読むための URL の始まり
 */
internal class PhotoCalls(
    private val services: RecordingServices,
    private val context: Context,
    private val localUrl: String,
) {
    /** 写真を選んでいる間の呼び出しの番号 */
    @Volatile
    var pickingCallId: String? = null

    /** 前の画面が、写真を選んだまま終わったときの残り物を消す */
    fun removeLeftovers() = services.launchPhotoWork { services.photos.close() }

    /** @param data 選択画面から返ってきたもの。選ばずに閉じたら null */
    fun receive(call: PluginCall, data: Intent?) {
        // 選んでいる間に画面が作り直されたら、投稿の途中の状態がなくなっているので、受け取らない
        if (call.callbackId != pickingCallId) return
        run(call) {
            // 選んでいる間にログインが切れたら、受け取らない
            requireLogin()
            val incoming = data?.chosenUris().orEmpty().map { ChosenPhoto(it, context.contentResolver) }
            services.photos.receive(incoming).toJsObject()
        }
    }

    fun match(call: PluginCall) {
        val ids = call.ids() ?: return call.reject("ids is required")
        runMatching(call) { it.match(ids) }
    }

    fun answer(call: PluginCall) {
        val questionId = call.getString("questionId") ?: return call.reject("questionId is required")
        val optionId = call.getString("optionId")
        runMatching(call) { it.answer(questionId, optionId) }
    }

    fun reselect(call: PluginCall) {
        val choiceId = call.getString("choiceId") ?: return call.reject("choiceId is required")
        val optionId = call.getString("optionId") ?: return call.reject("optionId is required")
        runMatching(call) { it.reselect(choiceId, optionId) }
    }

    fun remove(call: PluginCall) {
        val ids = call.ids() ?: return call.reject("ids is required")
        run(call) {
            services.photos.remove(ids)
            JSObject()
        }
    }

    fun close(call: PluginCall) = run(call) {
        services.photos.close()
        JSObject()
    }

    private fun runMatching(call: PluginCall, work: (PhotoMatcher) -> MatchStep) {
        val language = call.getString("language") ?: "en"
        run(call) {
            requireLogin()
            work(services.photos.matcher).toJsObject(language)
        }
    }

    private fun run(call: PluginCall, work: suspend () -> JSObject) = services.launchPhotoWork {
        try {
            call.resolve(work())
        } catch (_: TrackStoreException) {
            call.reject("the recording could not be read or changed")
        } catch (_: UnknownIdException) {
            call.reject("unknown id")
        } catch (_: StoreException) {
            call.reject("the login could not be read")
        } catch (_: NotLoggedInException) {
            call.reject("not logged in")
        } catch (_: RuntimeException) {
            // ここで受け止めないと、アプリごと落ちる。画面側は、失敗したことを知らせる
            call.reject("unexpected error")
        }
    }

    private fun requireLogin() {
        if (!PhotlasLogin.isLoggedIn(context)) throw NotLoggedInException()
    }

    private fun PickedPhotos.toJsObject() = jsObject(
        "photos" to JSArray(photos.map { it.toJsObject(urlOf(it)) }),
        "unreadableCount" to unreadableCount,
        "timeQrCount" to timeQrCount,
        "hasLargeClockGap" to hasLargeClockGap,
        "isOverLimit" to isOverLimit,
    )

    private fun urlOf(photo: PickedPhoto): String =
        FileUtils.getPortablePath(context, localUrl, Uri.fromFile(photo.file))
}

private class NotLoggedInException : Exception()

private fun PluginCall.ids(): List<String>? = getArray("ids")?.toList<Any>()?.filterIsInstance<String>()
