package jp.photlas.recording

import android.content.Context
import android.provider.Settings
import java.io.File
import java.time.Duration
import jp.photlas.auth.PhotlasLogin
import jp.photlas.auth.core.LoginEnd
import jp.photlas.recording.core.LocationFix
import jp.photlas.recording.core.NoticeBoard
import jp.photlas.recording.core.Recorder
import jp.photlas.recording.core.RecordingLimits
import jp.photlas.recording.core.RecordingStarter
import jp.photlas.recording.core.TrackStore
import jp.photlas.recording.core.TrackStoreException
import jp.photlas.recording.core.matching.PhotoInbox
import jp.photlas.recording.core.matching.PhotoMatcher
import jp.photlas.recording.core.matching.PhotoSelection
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.launch

/**
 * 位置の記録と、それを使う写真の処理をまとめたもの。
 *
 * 画面が作り直されても記録を続けるので、画面ごとには作らず、アプリの中で1つだけ作って使い回す。
 */
internal class RecordingServices private constructor(context: Context) {
    /** 1つずつ動かす。端末への書き込みを待つので、メインスレッドは使わない */
    private val dispatcher = Dispatchers.IO.limitedParallelism(1)
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)

    /** 写真の処理は時間がかかるので、記録の処理を待たせないように、別の列で1つずつ動かす */
    private val photoDispatcher = Dispatchers.IO.limitedParallelism(1)

    val notifications = RecordingNotifications(context)
    val tracker = LocationTracker(context, dispatcher.asExecutor())

    // バックアップと機種変更の移行の対象にならない場所に置く
    private val folder = File(context.noBackupFilesDir, "photlas-recording")
    private val store = TrackStore(folder, KeystoreParentKeyVault(), ::AndroidRecordDatabase)

    /** [launch] の中だけで使う */
    val recorder = Recorder(
        limitsForThisBuild(context),
        Recorder.Dependencies(
            store = store,
            notices = NoticeBoard(File(context.noBackupFilesDir, "photlas-recording-notices.json")),
            tracking = tracker,
            device = DeviceState(context, notifications),
            login = AppLogin(context),
            announcer = notifications,
        ),
    )
    val starter = RecordingStarter(recorder, dispatcher)

    /** 投稿する写真の受け取りと、撮影場所の推定（Spec#165）。[launchPhotoWork] の中だけで使う */
    val photos = PhotoSelection(PhotoInbox(File(context.cacheDir, "photlas-photos")), PhotoReader, PhotoMatcher(store))

    init {
        tracker.listener = object : LocationTracker.Listener {
            override fun onFix(fix: LocationFix) = recorder.receive(fix)
            override fun onBatteryChange() = recorder.batteryDidChange()
            override fun onLocationSettingsChange() = recorder.locationAccessDidChange()
            override fun onStoppedBySystem() = recorder.trackingDidStop()
        }
        PhotlasLogin.endHandlers.add(::eraseBeforeLoginEnds)
    }

    /** 記録の処理を、1つずつ動かす場所で動かす */
    fun launch(work: () -> Unit) {
        scope.launch { work() }
    }

    /** 写真の処理を、1つずつ動かす場所で動かす */
    fun launchPhotoWork(work: suspend () -> Unit) {
        scope.launch(photoDispatcher) { work() }
    }

    /** ログインの情報より先に消えるよう、この場で消す。記録と写真の後始末は、それぞれの処理を動かす場所で行う */
    private fun eraseBeforeLoginEnds(end: LoginEnd) {
        try {
            store.eraseEverything()
        } catch (_: TrackStoreException) {
            // 続けて呼ぶ loginDidEnd が、もう一度消す
        } finally {
            // 消すのに失敗しても、記録は必ず止める
            launch { recorder.loginDidEnd(isExpired = end == LoginEnd.EXPIRED) }
            launchPhotoWork { photos.loginDidEnd() }
        }
    }

    companion object {
        private var shared: RecordingServices? = null

        /** メインスレッドで呼ぶ */
        fun getOrCreate(context: Context): RecordingServices =
            shared ?: RecordingServices(context.applicationContext).also { shared = it }
    }
}

/**
 * 開発用のビルドだけ、決まりを変えられる。アプリを起動し直すと効く。元に戻すときは `delete` にする。
 *
 * 例: `adb shell settings put global photlas_max_recording_seconds 120`（電池は `photlas_min_battery_percent`）
 */
private fun limitsForThisBuild(context: Context): RecordingLimits {
    val limits = RecordingLimits()
    if (!BuildConfig.DEBUG) return limits
    val resolver = context.contentResolver
    val seconds = Settings.Global.getInt(resolver, "photlas_max_recording_seconds", limits.maxDuration.seconds.toInt())
    val percent = Settings.Global.getInt(resolver, "photlas_min_battery_percent", limits.minBatteryPercent)
    return limits.copy(maxDuration = Duration.ofSeconds(seconds.toLong()), minBatteryPercent = percent)
}
