package jp.photlas.recording

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.util.Base64
import android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL
import android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
import android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
import androidx.activity.result.ActivityResult
import androidx.lifecycle.lifecycleScope
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Duration
import java.time.Instant
import jp.photlas.recording.core.Recorder
import jp.photlas.recording.core.TimeQrCode
import jp.photlas.recording.core.TrackStoreException
import jp.photlas.recording.core.TrackSummary
import kotlinx.coroutines.launch

/**
 * 画面側（JavaScript）から、位置の記録と、撮影場所の推定（Spec#165）を呼べるようにする。
 *
 * 記録した位置は画面側に渡さない。渡す形は `frontend/src/native/photlasRecording.ts` と合わせる。
 */
@CapacitorPlugin(name = "PhotlasRecording")
class PhotlasRecordingPlugin : Plugin() {
    private lateinit var services: RecordingServices
    private lateinit var prompts: StartPrompts
    private lateinit var photoCalls: PhotoCalls
    private val tellChange: () -> Unit = { notifyListeners("changed", JSObject()) }

    override fun load() {
        services = RecordingServices.getOrCreate(context)
        prompts = StartPrompts(activity)
        photoCalls = PhotoCalls(services, context, bridge.localUrl)
        photoCalls.removeLeftovers()
        services.launch { services.recorder.onChange = tellChange }
        openProgressIfRequested(activity.intent)
    }

    /** 起動したときと、裏から戻ったときの両方で呼ばれる */
    override fun handleOnStart() {
        super.handleOnStart()
        services.notifications.isScreenShown = true
        services.launch { services.recorder.appDidOpen() }
    }

    override fun handleOnStop() {
        super.handleOnStop()
        services.notifications.isScreenShown = false
    }

    /** 記録は続くので、なくなった画面を覚えたままにしない。先に新しい画面が作られていれば、そのままにする */
    override fun handleOnDestroy() {
        super.handleOnDestroy()
        services.launch { if (services.recorder.onChange === tellChange) services.recorder.onChange = {} }
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        openProgressIfRequested(intent)
    }

    /** 起動した直後は、画面側の準備が済んでいないことがある。受け取る相手ができるまで取っておく */
    private fun openProgressIfRequested(intent: Intent?) {
        if (RecordingNotifications.isOpenedFromOngoing(intent)) notifyListeners("progressRequested", JSObject(), true)
    }

    @PluginMethod
    fun getStatus(call: PluginCall) = run(call) { recorder ->
        val status = recorder.status
        jsObject(
            "isRecording" to status.isRecording,
            "elapsedSeconds" to status.elapsed.inSeconds,
            "pointCount" to status.pointCount,
            "isExplained" to recorder.isExplained,
        )
    }

    @PluginMethod
    fun markExplained(call: PluginCall) = run(call) { recorder ->
        recorder.markExplained()
        JSObject()
    }

    /** 許可を求める画面を出している間にアプリの画面がなくなったら、記録を始めない */
    @PluginMethod
    fun start(call: PluginCall) {
        activity.lifecycleScope.launch {
            val refusal = services.starter.start(prompts::show)
            call.resolve(
                if (refusal == null) jsObject("status" to "started") else jsObject("status" to "refused", "reason" to refusal.code),
            )
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) = run(call) { recorder ->
        recorder.stop()
        JSObject()
    }

    @PluginMethod
    fun listTracks(call: PluginCall) = run(call) { recorder ->
        jsObject("tracks" to JSArray(recorder.summaries().map { it.toJsObject() }))
    }

    @PluginMethod
    fun deleteTrack(call: PluginCall) {
        val id = call.data.optLong("id", 0)
        if (id == 0L) return call.reject("id is required")
        run(call) { recorder -> jsObject("isDeleted" to recorder.delete(id)) }
    }

    @PluginMethod
    fun deleteAllTracks(call: PluginCall) = run(call) { recorder ->
        recorder.deleteAll()
        JSObject()
    }

    @PluginMethod
    fun takeNotices(call: PluginCall) = run(call) { recorder ->
        jsObject("notices" to JSArray(recorder.takeNotices().map { it.code }))
    }

    @PluginMethod
    fun getTimeQrCode(call: PluginCall) {
        val code = TimeQrCode(Instant.ofEpochMilli(System.currentTimeMillis()))
        val image = Base64.encodeToString(code.toSvg().encodeToByteArray(), Base64.NO_WRAP)
        call.resolve(
            jsObject("image" to "data:image/svg+xml;base64,$image", "remainingSeconds" to code.remaining.inSeconds),
        )
    }

    /** このアプリの画面だけを、消さず、明るくする。ほかのアプリに移れば、元の明るさに戻る */
    @PluginMethod
    fun setScreenBright(call: PluginCall) {
        val isBright = call.getBoolean("isBright", false) == true
        activity.runOnUiThread {
            val window = activity.window
            window.attributes = window.attributes.apply {
                screenBrightness = if (isBright) BRIGHTNESS_OVERRIDE_FULL else BRIGHTNESS_OVERRIDE_NONE
            }
            if (isBright) window.addFlags(FLAG_KEEP_SCREEN_ON) else window.clearFlags(FLAG_KEEP_SCREEN_ON)
            call.resolve()
        }
    }

    /** 端末の設定の、Photlas の画面を開く。端末の位置情報そのものがオフのときは、その設定の画面を開く */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val intent = if (call.getString("page") == "location") {
            Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        }
        activity.startActivity(intent)
        call.resolve()
    }

    // 投稿する写真（Spec#165）

    @PluginMethod
    fun pickPhotos(call: PluginCall) = try {
        photoCalls.pickingCallId = call.callbackId
        startActivityForResult(call, makePhotoChooserIntent(), "photosPicked")
    } catch (_: ActivityNotFoundException) {
        call.reject("there is no app to choose photos")
    }

    /** @param call 選んでいる間にアプリの画面が作り直されていたら、受け取る相手がもういない */
    @ActivityCallback
    private fun photosPicked(call: PluginCall?, result: ActivityResult) {
        if (call != null) photoCalls.receive(call, result.data)
    }

    @PluginMethod
    fun matchPhotos(call: PluginCall) = photoCalls.match(call)

    @PluginMethod
    fun answerClockQuestion(call: PluginCall) = photoCalls.answer(call)

    @PluginMethod
    fun reselectClock(call: PluginCall) = photoCalls.reselect(call)

    @PluginMethod
    fun removePhotos(call: PluginCall) = photoCalls.remove(call)

    @PluginMethod
    fun closePhotos(call: PluginCall) = photoCalls.close(call)

    private fun run(call: PluginCall, work: (Recorder) -> JSObject) = services.launch {
        try {
            call.resolve(work(services.recorder))
        } catch (_: TrackStoreException) {
            call.reject("the recording could not be read or changed")
        }
    }
}

private val Duration.inSeconds: Double get() = toMillis() / 1_000.0

/** 値が null の項目は入れない（画面側では undefined になる） */
internal fun jsObject(vararg values: Pair<String, Any?>): JSObject = JSObject().apply {
    for ((key, value) in values) if (value != null) put(key, value)
}

private fun TrackSummary.toJsObject(): JSObject = jsObject(
    "id" to id,
    "startedAt" to startedAt.toEpochMilli(),
    "timeZone" to timeZoneName,
    "durationSeconds" to duration.inSeconds,
    "pointCount" to pointCount,
    "endReason" to endReason?.code,
)
