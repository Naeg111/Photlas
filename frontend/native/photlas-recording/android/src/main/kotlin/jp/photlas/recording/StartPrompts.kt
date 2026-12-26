package jp.photlas.recording

import android.Manifest.permission.ACCESS_COARSE_LOCATION
import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.Manifest.permission.POST_NOTIFICATIONS
import androidx.activity.ComponentActivity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import jp.photlas.recording.core.StartPrompt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.tasks.await

/**
 * 記録を始めるのに要る許可を、OS の画面で求める。
 *
 * 画面を作るときに毎回作る。断られたかどうかは返さない（呼ぶ側が、あとの端末の状態で確かめる）。メインスレッドで使う。
 */
internal class StartPrompts(private val activity: ComponentActivity) {
    private var closed = CompletableDeferred<Unit>()
    private val permissionPage = activity.registerForActivityResult(RequestMultiplePermissions()) { closed.complete(Unit) }
    private val settingPage = activity.registerForActivityResult(StartIntentSenderForResult()) { closed.complete(Unit) }

    /** 利用者が答えるまで待つ */
    suspend fun show(prompt: StartPrompt) = when (prompt) {
        // 「おおよその位置情報」も一緒に求めないと、OS が画面を出さない
        StartPrompt.LOCATION_PERMISSION -> askPermission(ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION)
        StartPrompt.LOCATION_SWITCH -> askToTurnOnLocation()
        StartPrompt.NOTIFICATION_PERMISSION -> askPermission(POST_NOTIFICATIONS)
    }

    private suspend fun askPermission(vararg permissions: String) = waitUntilClosed {
        permissionPage.launch(arrayOf(*permissions))
    }

    /** 端末の位置情報を、その場でオンにできる OS の画面を出す */
    private suspend fun askToTurnOnLocation() {
        val request = LocationSettingsRequest.Builder().addLocationRequest(recordingLocationRequest).build()
        try {
            LocationServices.getSettingsClient(activity).checkLocationSettings(request).await()
        } catch (exception: ResolvableApiException) {
            waitUntilClosed { settingPage.launch(IntentSenderRequest.Builder(exception.resolution).build()) }
        } catch (_: ApiException) {
            // この画面を出せない端末では、設定の画面を案内する
        }
    }

    private suspend fun waitUntilClosed(open: () -> Unit) {
        closed = CompletableDeferred()
        open()
        closed.await()
    }
}
