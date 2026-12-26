package jp.photlas.recording

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private const val EXTRA_SESSION = "session"

/**
 * 記録中の通知を出し、アプリを裏に回しても位置を受け取れるようにする。
 *
 * 位置を受け取るのは [LocationTracker] で、ここでは OS に「動き続けてよい」と認めてもらうだけ。
 */
class RecordingForegroundService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val services by lazy { RecordingServices.getOrCreate(this) }

    /** 今受け持っている記録。[LocationTracker] が、始めるたびに番号を付ける */
    private var session: Int? = null

    override fun onBind(intent: Intent?): IBinder? = null

    // アプリが OS に終了させられたら、続きからは記録しない。次にアプリを開いたときに「途切れ」として知らせる
    // startForeground が例外を投げても、OS は「呼ばれた」とみなすので、ここで止めてもアプリは落ちない（Android 16 で確かめた）
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = intent?.getIntExtra(EXTRA_SESSION, 0)
        this.session = session
        try {
            val notification = services.notifications.createOngoing()
            startForeground(RecordingNotifications.ONGOING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } catch (_: IllegalStateException) {
            // 始めるのと同時にアプリが裏に回って、OS に断られた。onDestroy から記録が止まる
            stopSelf(startId)
        } catch (_: SecurityException) {
            // 始めるのと同時に、位置情報の許可を外された
            stopSelf(startId)
        }
        scope.launch {
            // 通知を出す前に外から止めると、OS がアプリを落とすので、ここで記録の終わりを待って自分で止まる
            services.tracker.activeSession.first { it != session }
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
        session?.let { services.tracker.serviceDidStop(it) }
    }

    companion object {
        /** OS に断られたら、IllegalStateException を投げる */
        fun start(context: Context, session: Int) {
            context.startForegroundService(
                Intent(context, RecordingForegroundService::class.java).putExtra(EXTRA_SESSION, session),
            )
        }
    }
}

/** 記録中の通知の「停止」ボタンを押したとき */
class StopButtonReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val services = RecordingServices.getOrCreate(context)
        services.launch { services.recorder.stop() }
    }
}
