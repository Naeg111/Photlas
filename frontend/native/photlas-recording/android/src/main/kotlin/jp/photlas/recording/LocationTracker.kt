package jp.photlas.recording

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.Location
import android.location.LocationManager
import com.google.android.gms.location.LocationListener
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.Tasks
import java.time.Duration
import java.time.Instant
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import jp.photlas.recording.core.LocationFix
import jp.photlas.recording.core.LocationTracking
import jp.photlas.recording.core.TrackPoint
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** 位置を取りに行く間隔。仮の値。実機で電池の減り方を測って見直す（Spec#164 の7章） */
private const val INTERVAL_MILLIS = 1_000L

/** 位置の受け取りを OS に頼んで、返事を待つ長さ。ふつうはすぐ返る */
private const val REQUEST_TIMEOUT_SECONDS = 5L

/** 点を保存するかはアプリが決めるので、距離では絞り込まずに、届いた位置を全部受け取る */
internal val recordingLocationRequest: LocationRequest =
    LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, INTERVAL_MILLIS).build()

/**
 * OS から位置を受け取る。記録している間だけ、電池と位置情報の設定の変化も見張る。
 *
 * @param executor 記録の処理を1つずつ動かす場所。[LocationTracking] の関数も、ここから呼ばれる
 */
internal class LocationTracker(private val context: Context, private val executor: Executor) : LocationTracking {
    /** OS から届いた変化の渡し先。どれも [executor] で呼ぶ */
    interface Listener {
        fun onFix(fix: LocationFix)

        fun onBatteryChange()

        fun onLocationSettingsChange()

        /** 記録中に、OS がサービスを止めた */
        fun onStoppedBySystem()
    }

    var listener: Listener? = null

    private val client = LocationServices.getFusedLocationProviderClient(context)
    private val locationListener = LocationListener { location ->
        // 誤差が分からない位置は、照合で信頼度を決められないので使わない
        if (location.hasAccuracy()) listener?.onFix(location.toFix())
    }
    private val deviceReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = executor.execute {
            when (intent.action) {
                Intent.ACTION_BATTERY_CHANGED -> listener?.onBatteryChange()
                LocationManager.MODE_CHANGED_ACTION -> listener?.onLocationSettingsChange()
            }
        }
    }

    private var lastSession = 0
    private val currentSession = MutableStateFlow<Int?>(null)

    /** 記録中の番号。始めるたびに新しくなり、記録していなければ null */
    val activeSession: StateFlow<Int?> get() = currentSession

    override fun begin(): Boolean {
        // サービスは別のスレッドで動き出し、すぐに番号を見るので、先に決めておく
        lastSession += 1
        currentSession.value = lastSession
        val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED).apply { addAction(LocationManager.MODE_CHANGED_ACTION) }
        context.registerReceiver(deviceReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        if (requestLocations() && startService()) return true
        end()
        return false
    }

    /**
     * Google Play 開発者サービスが使えないなどで、位置を受け取れなければ false。
     *
     * 結果を待たずに始めると、「記録中」と出たまま、位置が1つも残らない記録になる。
     */
    // 許可は、記録を始める直前に Recorder が確かめている
    @SuppressLint("MissingPermission")
    private fun requestLocations(): Boolean = try {
        val request = client.requestLocationUpdates(recordingLocationRequest, executor, locationListener)
        Tasks.await(request, REQUEST_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        true
    } catch (_: ExecutionException) {
        false
    } catch (_: TimeoutException) {
        false
    } catch (_: SecurityException) {
        // 始めるのと同時に、位置情報の許可を外された
        false
    }

    private fun startService(): Boolean = try {
        RecordingForegroundService.start(context, lastSession)
        true
    } catch (_: IllegalStateException) {
        // アプリが裏に回っていると、OS に断られる
        false
    }

    /** サービスは、番号が変わったのを見て、自分で止まる */
    override fun end() {
        currentSession.value = null
        client.removeLocationUpdates(locationListener)
        context.unregisterReceiver(deviceReceiver)
    }

    /** サービスが止まったときに呼ぶ。記録中のものなら、OS に止められたということ */
    fun serviceDidStop(session: Int) = executor.execute {
        if (session == currentSession.value) listener?.onStoppedBySystem()
    }
}

private fun Location.toFix() = LocationFix(
    point = TrackPoint(Instant.ofEpochMilli(time), latitude, longitude, accuracy.toDouble()),
    isMock = isMock,
    measuredUptime = Duration.ofMillis(elapsedRealtimeMillis),
)
