package jp.photlas.recording.core

import java.io.File
import java.security.ProviderException
import java.time.Duration
import java.time.Instant
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import jp.photlas.recording.core.matching.CameraId
import jp.photlas.recording.core.matching.CameraRecord
import jp.photlas.recording.core.matching.UtcOffset

/** 端末の安全な鍵の置き場所の代わり */
class FakeParentKeyVault : ParentKeyVault {
    var current: SecretKey? = null
    var isBroken = false

    override fun load(): SecretKey? = perform { current }

    override fun create(): SecretKey = perform { makeKey().also { current = it } }

    override fun delete() = perform { current = null }

    private fun <T> perform(work: () -> T): T {
        if (isBroken) throw ProviderException("Keystore operation failed")
        return work()
    }

    companion object {
        fun makeKey(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }
}

/** 2026-12-26 09:00:00 UTC から数えた時刻 */
fun at(seconds: Number): Instant =
    Instant.ofEpochSecond(1_798_275_600).plusMillis((seconds.toDouble() * 1_000).toLong())

fun pointAt(seconds: Number, latitude: Double = 35.681236, longitude: Double = 139.767125) =
    TrackPoint(at(seconds), latitude, longitude, accuracyMeters = 5.0)

fun sessionStartedAt(seconds: Number = 0) = SessionInfo.start(at(seconds), "Asia/Tokyo")

/** 空の名前にすると「不明なカメラ」になる */
fun camera(model: String) = CameraId.of(make = if (model.isEmpty()) null else "Maker", model = model, serialNumber = null)

fun hours(hours: Int) = UtcOffset(hours * 60)

/** スマートフォンの時差が [phone] 時間のとき、カメラ A の時計は [camera] 時間の時差だった */
internal fun confirmedRecord(phone: Int, camera: Int, usedAt: Instant = at(0)) =
    CameraRecord.Confirmed(camera("A"), phoneOffset = hours(phone), cameraOffset = hours(camera), usedAt = usedAt)

/** フォルダの中の全ファイルの中身をつなげたもの。平文が残っていないかを調べるのに使う */
val File.allBytes: ByteArray
    get() = listFiles().orEmpty().fold(ByteArray(0)) { bytes, file -> bytes + file.readBytes() }

operator fun ByteArray.contains(part: ByteArray): Boolean =
    indices.any { start -> start + part.size <= size && part.indices.all { this[start + it] == part[it] } }

class FakeTracking : LocationTracking {
    var isRunning = false
        private set
    var canBegin = true

    override fun begin(): Boolean {
        isRunning = canBegin
        return canBegin
    }

    override fun end() {
        isRunning = false
    }
}

/** 端末の時計・電池・許可の代わり */
class FakeDevice : RecordingDevice {
    override var now = at(0)
    override var uptime: Duration = Duration.ofSeconds(1_000)
    override var battery = BatteryState(percent = 80, isCharging = false)
    override var timeZoneName = "Asia/Tokyo"
    override var freeBytes = 1_000_000_000L
    override var locationAccess = LocationAccess.PRECISE
    override var canShowNotifications = true

    /** 端末の時計と、起動してからの時間を、同じだけ進める */
    fun advance(seconds: Long) {
        now = now.plusSeconds(seconds)
        uptime = uptime.plusSeconds(seconds)
    }
}

class FakeLogin : LoginChecking {
    override var isLoggedIn: Boolean? = true
}

class FakeAnnouncer : StopAnnouncing {
    val announced = mutableListOf<RecordingNotice>()
    var canDeliver = false

    override fun announce(notice: RecordingNotice): Boolean {
        announced += notice
        return canDeliver
    }
}
