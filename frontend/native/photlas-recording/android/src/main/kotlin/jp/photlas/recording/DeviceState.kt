package jp.photlas.recording

import android.Manifest.permission.ACCESS_COARSE_LOCATION
import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.location.LocationManager
import android.os.BatteryManager
import android.os.SystemClock
import java.security.UnrecoverableKeyException
import java.time.Duration
import java.time.Instant
import java.util.TimeZone
import javax.crypto.SecretKey
import jp.photlas.auth.KeystoreKey
import jp.photlas.auth.PhotlasLogin
import jp.photlas.auth.core.StoreException
import jp.photlas.recording.core.BatteryState
import jp.photlas.recording.core.LocationAccess
import jp.photlas.recording.core.LoginChecking
import jp.photlas.recording.core.ParentKeyVault
import jp.photlas.recording.core.RecordingDevice

/** 端末の時計・電池・空き容量・許可 */
internal class DeviceState(
    private val context: Context,
    private val notifications: RecordingNotifications,
) : RecordingDevice {
    private val locationManager = context.getSystemService(LocationManager::class.java)

    override val now: Instant get() = Instant.ofEpochMilli(System.currentTimeMillis())
    override val uptime: Duration get() = Duration.ofMillis(SystemClock.elapsedRealtime())
    override val timeZoneName: String get() = TimeZone.getDefault().id
    override val freeBytes: Long get() = context.noBackupFilesDir.usableSpace
    override val canShowNotifications: Boolean get() = notifications.canShowOngoing

    override val battery: BatteryState
        get() {
            // 受け取る相手を渡さないと、OS が覚えている最新の状態がすぐ返ってくる
            val state = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = state?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = state?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            val status = state?.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            return BatteryState(
                percent = if (level >= 0 && scale > 0) level * 100 / scale else null,
                isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL,
            )
        }

    override val locationAccess: LocationAccess
        get() = when {
            isGranted(ACCESS_FINE_LOCATION) ->
                if (locationManager.isLocationEnabled) LocationAccess.PRECISE else LocationAccess.TURNED_OFF
            isGranted(ACCESS_COARSE_LOCATION) -> LocationAccess.APPROXIMATE
            else -> LocationAccess.DENIED
        }

    private fun isGranted(permission: String) = context.checkSelfPermission(permission) == PERMISSION_GRANTED
}

/** 記録を始める前の、ログインの確認 */
internal class AppLogin(private val context: Context) : LoginChecking {
    override val isLoggedIn: Boolean?
        get() = try {
            PhotlasLogin.isLoggedIn(context)
        } catch (_: StoreException) {
            null
        }
}

/** 親の鍵を、この端末の Keystore だけに置く。バックアップや機種変更では移らない */
internal class KeystoreParentKeyVault : ParentKeyVault {
    // 前の版が保存した記録を読めなくなるので、名前を変えない
    private val key = KeystoreKey(alias = "jp.photlas.recording.parentKey")

    override fun load(): SecretKey? = try {
        key.load()
    } catch (_: UnrecoverableKeyException) {
        // 端末の中で鍵が壊れていて、待っても直らない
        null
    }

    override fun create(): SecretKey = key.create()

    override fun delete() = key.delete()
}
