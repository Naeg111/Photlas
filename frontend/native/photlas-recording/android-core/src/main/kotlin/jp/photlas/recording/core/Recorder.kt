package jp.photlas.recording.core

import java.time.Duration
import java.time.Instant
import jp.photlas.recording.core.TrackStoreException.Reason

/**
 * 記録を始められない理由。
 *
 * @property code 画面側に渡す名前。`frontend/src/native/photlasRecording.ts` と合わせる
 */
enum class RecordingRefusal(val code: String) {
    ALREADY_RECORDING("alreadyRecording"),
    NOT_LOGGED_IN("notLoggedIn"),

    /** 説明画面をまだ出していない */
    NOT_EXPLAINED("notExplained"),
    LOCATION_DENIED("locationDenied"),
    PRECISE_LOCATION_OFF("preciseLocationOff"),

    /** 端末の位置情報そのものがオフ */
    LOCATION_OFF("locationOff"),
    NOTIFICATIONS_OFF("notificationsOff"),
    BATTERY_LOW("batteryLow"),
    STORAGE_LOW("storageLow"),
    CANNOT_SAVE("cannotSave"),
}

data class RecordingStatus(val isRecording: Boolean, val elapsed: Duration, val pointCount: Int)

/**
 * 画面の一覧に出す内容。位置は入れない。
 *
 * @property timeZoneName 記録を始めたときのタイムゾーン
 * @property endReason 記録中なら null
 */
data class TrackSummary(
    val id: Long,
    val startedAt: Instant,
    val timeZoneName: String,
    val duration: Duration,
    val pointCount: Int,
    val endReason: EndReason?,
)

/**
 * 位置の記録の開始・停止と、途切れた記録・古い記録の後始末を受け持つ。iOS 版の `Recorder` と動きを合わせる。
 *
 * 端末への書き込みを待つので、メインスレッドでは使わない。1つずつ動かす場所（`limitedParallelism(1)`）の中だけで呼ぶ。
 */
class Recorder(private val limits: RecordingLimits, private val dependencies: Dependencies) {
    /** 記録に使う、外側の部品 */
    class Dependencies(
        internal val store: TrackStore,
        internal val notices: NoticeBoard,
        internal val tracking: LocationTracking,
        internal val device: RecordingDevice,
        internal val login: LoginChecking,
        internal val announcer: StopAnnouncing,
    )

    /** 記録の状態か、知らせが変わったときに呼ぶ */
    var onChange: () -> Unit = {}

    private val store get() = dependencies.store
    private val device get() = dependencies.device
    private var ongoing: OngoingTrack? = null

    /** 空き容量がないなどで保存できなかった、終わりの情報 */
    private var unsavedEnding: Pair<Long, SessionInfo>? = null

    // 状態

    val status: RecordingStatus
        get() = ongoing?.let { RecordingStatus(isRecording = true, it.elapsed(device.uptime), it.pointCount) }
            ?: RecordingStatus(isRecording = false, Duration.ZERO, pointCount = 0)

    /** 読めなければ [TrackStoreException] を投げる */
    fun summaries(): List<TrackSummary> = store.sessions().map { (id, info, pointCount) ->
        val elapsed = ongoing?.takeIf { it.id == id }?.elapsed(device.uptime)
        TrackSummary(id, info.startedAt, info.timeZones.first().name, elapsed ?: info.duration, pointCount, info.endReason)
    }

    /** 説明画面を出したか */
    val isExplained: Boolean get() = store.isExplained

    /** 保存できなければ [TrackStoreException] を投げる */
    fun markExplained() = store.markExplained()

    fun takeNotices(): List<RecordingNotice> = dependencies.notices.takeAll()

    // 開始と停止

    /** 今は記録を始められない理由。始められるなら null */
    fun findRefusal(): RecordingRefusal? {
        if (ongoing != null) return RecordingRefusal.ALREADY_RECORDING
        val isLoggedIn = dependencies.login.isLoggedIn ?: return RecordingRefusal.CANNOT_SAVE
        if (!isLoggedIn) return RecordingRefusal.NOT_LOGGED_IN
        if (!store.isExplained) return RecordingRefusal.NOT_EXPLAINED
        return findDeviceRefusal()
    }

    private fun findDeviceRefusal(): RecordingRefusal? = when (device.locationAccess) {
        LocationAccess.DENIED -> RecordingRefusal.LOCATION_DENIED
        LocationAccess.APPROXIMATE -> RecordingRefusal.PRECISE_LOCATION_OFF
        LocationAccess.TURNED_OFF -> RecordingRefusal.LOCATION_OFF
        LocationAccess.PRECISE -> when {
            !device.canShowNotifications -> RecordingRefusal.NOTIFICATIONS_OFF
            device.battery.isTooLow(limits) -> RecordingRefusal.BATTERY_LOW
            device.freeBytes < limits.requiredFreeBytes -> RecordingRefusal.STORAGE_LOW
            else -> null
        }
    }

    /** 記録を始める。始められなければ、理由を返す */
    fun start(): RecordingRefusal? {
        findRefusal()?.let { return it }
        tidyRecords()
        val info = SessionInfo.start(device.now, device.timeZoneName)
        val id = try {
            store.createSession(info)
        } catch (_: TrackStoreException) {
            return RecordingRefusal.CANNOT_SAVE
        }
        ongoing = OngoingTrack(id, info, startedUptime = device.uptime)
        if (!dependencies.tracking.begin()) return cancelStart(id)
        onChange()
        return null
    }

    /** 始めるのと同時にアプリが裏に回ったときなど、OS に断られた。理由の細かい違いは利用者には関係ないので、まとめる */
    private fun cancelStart(id: Long): RecordingRefusal {
        ongoing = null
        try {
            store.delete(id)
        } catch (_: TrackStoreException) {
            // 残っても、次にアプリを開いたときに途切れた記録として片付く
        }
        return RecordingRefusal.CANNOT_SAVE
    }

    /** 利用者が自分で止める */
    fun stop() = finish(EndReason.MANUAL)

    // 端末からの知らせ

    fun receive(fix: LocationFix) {
        if (ongoing == null || endIfLimitReached() || endIfOnlyMock(fix) || fix.isMock) return
        try {
            followTimeZone()
            save(fix)
        } catch (exception: TrackStoreException) {
            // 見つからないのは、ログインの側が記録を消したとき。続けて loginDidEnd が呼ばれるので、後始末はそこで行う
            if (exception.reason != Reason.SESSION_NOT_FOUND) finish(EndReason.CANNOT_SAVE)
        }
    }

    fun batteryDidChange() {
        endIfLimitReached()
    }

    fun locationAccessDidChange() {
        if (device.locationAccess != LocationAccess.PRECISE) finish(EndReason.LOCATION_SETTINGS_CHANGED)
    }

    /** アプリが「最近使ったアプリ」から消されたなどで、位置を受け取る仕組みを OS に止められたとき */
    fun trackingDidStop() {
        val interrupted = ongoing ?: return
        finish(EndReason.INTERRUPTED, interrupted.lastPoint?.time ?: interrupted.info.startedAt)
    }

    // アプリの起動

    /** アプリの画面が開いたとき（起動したときと、裏から戻ったとき）に呼ぶ */
    fun appDidOpen() {
        val isLoggedIn = dependencies.login.isLoggedIn ?: return
        if (isLoggedIn) {
            tidyRecords()
            endIfLimitReached()
        } else if (store.hasLeftovers) {
            loginDidEnd(isExpired = true)
        }
        onChange()
    }

    // 削除

    /** 記録を1つ消す。記録中のものは消さずに false を返す。消せなければ [TrackStoreException] を投げる */
    fun delete(id: Long): Boolean {
        if (id == ongoing?.id) return false
        store.delete(id)
        return true
    }

    /** すべての記録を消す。記録中なら、止めてから消す。消せなければ [TrackStoreException] を投げる */
    fun deleteAll() {
        discardOngoing()
        unsavedEnding = null
        try {
            store.eraseRecords()
        } finally {
            onChange()
        }
    }

    /**
     * ログインが終わったので、記録と説明画面の印を消す。
     *
     * @param isExpired 自分でログアウトしたのではなく、ログインが切れたか
     */
    fun loginDidEnd(isExpired: Boolean) {
        val wasRecording = ongoing != null
        discardOngoing()
        unsavedEnding = null
        try {
            store.eraseEverything()
        } catch (_: TrackStoreException) {
            // 消せなくても、次にアプリを開いたときに消し直す
        }
        if (wasRecording && isExpired) tell(RecordingNotice.LOGIN_EXPIRED)
        onChange()
    }

    // 記録中

    private fun endIfLimitReached(): Boolean {
        val track = ongoing ?: return false
        if (track.elapsed(device.uptime) >= limits.maxDuration) {
            finish(EndReason.TIME_LIMIT, track.info.startedAt + limits.maxDuration)
        } else if (device.battery.isTooLow(limits)) {
            finish(EndReason.BATTERY)
        }
        return ongoing == null
    }

    private fun endIfOnlyMock(fix: LocationFix): Boolean {
        val duration = ongoing?.measureMock(fix.isMock, device.uptime) ?: return false
        if (duration < limits.mockLocationGrace) return false
        finish(EndReason.SIMULATED_LOCATION)
        return true
    }

    private fun followTimeZone() {
        val track = ongoing ?: return
        val timeZoneName = device.timeZoneName
        if (track.info.timeZones.last().name == timeZoneName) return
        val info = track.info.movedToTimeZone(timeZoneName, device.now)
        store.update(info, track.id)
        track.info = info
    }

    private fun save(fix: LocationFix) {
        val track = ongoing ?: return
        if (track.isMeasuredBeforeStart(fix)) return
        val point = fix.toPoint(device)
        if (!track.shouldSave(point, limits)) return
        store.append(point, track.id)
        track.didSave(point)
    }

    // 終わり

    private fun finish(reason: EndReason, time: Instant = device.now) {
        val finished = ongoing ?: return
        discardOngoing()
        unsavedEnding = finished.id to finished.info.ended(time, reason)
        saveUnsavedEnding()
        RecordingNotice.of(reason)?.let { tell(it) }
        onChange()
    }

    private fun discardOngoing() {
        if (ongoing == null) return
        ongoing = null
        dependencies.tracking.end()
    }

    /** 保存できなければ取っておき、次にアプリを開いたときにもう一度試す */
    private fun saveUnsavedEnding() {
        val (id, info) = unsavedEnding ?: return
        try {
            store.update(info, id)
            unsavedEnding = null
        } catch (exception: TrackStoreException) {
            if (exception.reason == Reason.SESSION_NOT_FOUND) unsavedEnding = null
        }
    }

    /** 途切れたときはアプリが閉じているので、通知は出さず、次に開いたときに知らせる */
    private fun tell(notice: RecordingNotice) {
        val isDelivered = notice != RecordingNotice.INTERRUPTED && dependencies.announcer.announce(notice)
        if (!isDelivered) dependencies.notices.add(notice)
    }

    // 後始末

    /** 途切れた記録を終わりにし、保存期間を過ぎた記録を消す。読めない記録は、消して作り直せるようにする */
    private fun tidyRecords() {
        saveUnsavedEnding()
        try {
            store.sessions().filter { it.id != ongoing?.id }.forEach(::tidy)
            store.deleteCameraRecords(usedBefore = device.now - limits.retention)
        } catch (exception: TrackStoreException) {
            // 今だけ読めないときや保存できないときは、次にアプリを開いたときにもう一度試す
            if (exception.reason == Reason.UNREADABLE) eraseUnreadableRecords()
        }
    }

    private fun tidy(track: StoredTrack) {
        val info = if (track.info.endedAt == null) endInterrupted(track) else track.info
        val endedAt = info.endedAt ?: return
        if (Duration.between(endedAt, device.now) > limits.retention) store.delete(track.id)
    }

    private fun endInterrupted(track: StoredTrack): SessionInfo {
        val lastTime = store.lastPoint(track.id)?.time ?: track.info.startedAt
        val info = track.info.ended(lastTime, EndReason.INTERRUPTED)
        store.update(info, track.id)
        tell(RecordingNotice.INTERRUPTED)
        return info
    }

    private fun eraseUnreadableRecords() {
        discardOngoing()
        try {
            store.eraseRecords()
        } catch (_: TrackStoreException) {
            // 消せなくても、次にアプリを開いたときに消し直す
        }
        dependencies.notices.add(RecordingNotice.UNREADABLE)
    }
}
