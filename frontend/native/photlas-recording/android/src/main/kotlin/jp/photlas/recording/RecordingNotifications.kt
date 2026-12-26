package jp.photlas.recording

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import jp.photlas.recording.core.RecordingNotice
import jp.photlas.recording.core.StopAnnouncing

/** 通知を押したら、記録中の画面を開く印 */
private const val EXTRA_OPENS_PROGRESS = "jp.photlas.recording.opensProgress"

/** 位置の記録の通知。場所や点の数は出さない */
internal class RecordingNotifications(private val context: Context) : StopAnnouncing {
    private val manager = context.getSystemService(NotificationManager::class.java)

    /** アプリの画面が出ているか。出ているときは、止まったことを画面の中で知らせる */
    @Volatile
    var isScreenShown = false

    init {
        manager.createNotificationChannels(
            listOf(
                // 記録中はずっと出すので、音を鳴らさない
                NotificationChannel(
                    ONGOING_CHANNEL, context.getString(R.string.recording_channel_ongoing), NotificationManager.IMPORTANCE_LOW,
                ),
                NotificationChannel(
                    STOPPED_CHANNEL, context.getString(R.string.recording_channel_stopped),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ),
            ),
        )
    }

    val canShowOngoing: Boolean get() = canShow(ONGOING_CHANNEL)

    /** 記録している間、出し続ける通知。経過時間は、OS が秒ごとに進める */
    fun createOngoing(): Notification = Notification.Builder(context, ONGOING_CHANNEL)
        .setSmallIcon(R.drawable.recording_ic_footprints)
        .setContentTitle(context.getString(R.string.recording_ongoing))
        .setWhen(System.currentTimeMillis())
        .setUsesChronometer(true)
        .setOngoing(true)
        .setCategory(Notification.CATEGORY_SERVICE)
        // 指定しないと、出るのが10秒ほど遅れることがある
        .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        .setContentIntent(createOpenIntent(opensProgress = true))
        .addAction(Notification.Action.Builder(null, context.getString(R.string.recording_stop), createStopIntent()).build())
        .build()

    override fun announce(notice: RecordingNotice): Boolean {
        val text = notice.text ?: return false
        if (isScreenShown || !canShow(STOPPED_CHANNEL)) return false
        val body = context.getString(text)
        val notification = Notification.Builder(context, STOPPED_CHANNEL)
            .setSmallIcon(R.drawable.recording_ic_footprints)
            .setContentTitle(context.getString(R.string.recording_stopped_title))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(createOpenIntent(opensProgress = false))
            .setAutoCancel(true)
            .build()
        manager.notify(notice.name, STOPPED_ID, notification)
        return true
    }

    private fun canShow(channel: String): Boolean = manager.areNotificationsEnabled() &&
        manager.getNotificationChannel(channel)?.importance != NotificationManager.IMPORTANCE_NONE

    private fun createOpenIntent(opensProgress: Boolean): PendingIntent? {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        intent.putExtra(EXTRA_OPENS_PROGRESS, opensProgress)
        // 番号を分けないと、2種類の通知が同じ印のものになる
        val requestCode = if (opensProgress) 1 else 0
        return PendingIntent.getActivity(
            context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun createStopIntent(): PendingIntent =
        PendingIntent.getBroadcast(context, 0, Intent(context, StopButtonReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)

    private val RecordingNotice.text: Int?
        get() = when (this) {
            RecordingNotice.TIME_LIMIT -> R.string.recording_stopped_time_limit
            RecordingNotice.BATTERY -> R.string.recording_stopped_battery
            RecordingNotice.CANNOT_SAVE -> R.string.recording_stopped_cannot_save
            RecordingNotice.LOCATION_SETTINGS_CHANGED -> R.string.recording_stopped_location_settings_changed
            RecordingNotice.SIMULATED_LOCATION -> R.string.recording_stopped_simulated_location
            RecordingNotice.LOGIN_EXPIRED -> R.string.recording_stopped_login_expired
            // どちらも、アプリを開いたときに分かる
            RecordingNotice.INTERRUPTED, RecordingNotice.UNREADABLE -> null
        }

    companion object {
        /** 記録中の通知の番号 */
        const val ONGOING_ID = 1
        private const val STOPPED_ID = 2

        // 変えると、利用者が端末で変えた通知の設定が元に戻る
        private const val ONGOING_CHANNEL = "recording.ongoing"
        private const val STOPPED_CHANNEL = "recording.stopped"

        /** 記録中の通知を押して、アプリが開いたか */
        fun isOpenedFromOngoing(intent: Intent?): Boolean = intent?.getBooleanExtra(EXTRA_OPENS_PROGRESS, false) == true
    }
}
