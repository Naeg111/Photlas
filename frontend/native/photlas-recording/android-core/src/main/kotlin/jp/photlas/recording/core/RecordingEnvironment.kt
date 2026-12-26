package jp.photlas.recording.core

import java.time.Duration
import java.time.Instant

/**
 * 端末から届いた位置。
 *
 * OS が位置に付ける時刻は、GPS 衛星の時刻のことも端末の時計の時刻のこともあるので、受け取らない。
 *
 * @property accuracyMeters 誤差
 * @property isMock OS が「偽の位置」の印を付けたか
 * @property measuredUptime 測った時点（端末が起動してからの時間）。[RecordingDevice.uptime] と比べられる
 */
data class LocationFix(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
    val isMock: Boolean,
    val measuredUptime: Duration,
) {
    /** 測った時刻を、端末の時計で表す。記録の始まりと終わり・時刻合わせ用の QR コードと同じ時計にそろえるため */
    internal fun toPoint(device: RecordingDevice) =
        TrackPoint(device.now - (device.uptime - measuredUptime), latitude, longitude, accuracyMeters)
}

/** @property percent 電池の残り（%）。読めないときは null */
data class BatteryState(val percent: Int?, val isCharging: Boolean) {
    internal fun isTooLow(limits: RecordingLimits): Boolean =
        !isCharging && percent != null && percent <= limits.minBatteryPercent
}

/** 位置情報を使えるか */
enum class LocationAccess {
    PRECISE,

    /** 「おおよその位置情報」しか許可されていない */
    APPROXIMATE,
    DENIED,

    /** アプリには許可されているが、端末の位置情報そのものがオフ */
    TURNED_OFF,
}

/** 位置を受け取り始める・やめる処理 */
interface LocationTracking {
    /** OS に断られて始められなければ、false を返す */
    fun begin(): Boolean

    fun end()
}

/** 端末の今の状態 */
interface RecordingDevice {
    /** ミリ秒まで */
    val now: Instant

    /** 端末が起動してからの時間。眠っている間も進み、端末の時計を変えても変わらないもの */
    val uptime: Duration
    val battery: BatteryState

    /** 例: `Asia/Tokyo` */
    val timeZoneName: String
    val freeBytes: Long
    val locationAccess: LocationAccess

    /** 記録中の通知を出せるか。出せないと、通知から止められない */
    val canShowNotifications: Boolean
}

interface LoginChecking {
    /** 今だけ確かめられないときは null */
    val isLoggedIn: Boolean?
}

/** 記録が止まったことを、通知で知らせる処理 */
interface StopAnnouncing {
    /** 通知を出したら true。アプリの画面が出ているときなど、出さなかったら false（画面の中で知らせる） */
    fun announce(notice: RecordingNotice): Boolean
}
