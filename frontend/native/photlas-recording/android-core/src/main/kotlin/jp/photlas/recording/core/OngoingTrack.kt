package jp.photlas.recording.core

import java.time.Duration

/**
 * 記録中の1回分の状態。
 *
 * @property startedUptime 記録を始めたときの、端末が起動してからの時間。端末の時計を変えられても、経過時間を正しく数えるのに使う
 */
internal class OngoingTrack(val id: Long, var info: SessionInfo, private val startedUptime: Duration) {
    var pointCount = 0
        private set
    var lastPoint: TrackPoint? = null
        private set

    /** 偽の位置だけが届き始めた時点（端末が起動してからの時間） */
    private var mockSince: Duration? = null

    fun elapsed(uptime: Duration): Duration = uptime - startedUptime

    /** 偽の位置だけが続いている長さを数える。本物が届いたら、数え直す */
    fun measureMock(isMock: Boolean, uptime: Duration): Duration {
        mockSince = if (isMock) mockSince ?: uptime else null
        return uptime - (mockSince ?: uptime)
    }

    /** 始めた直後には、OS が前に取っておいた古い位置が届くことがある */
    fun isMeasuredBeforeStart(fix: LocationFix): Boolean = fix.measuredUptime < startedUptime

    fun shouldSave(point: TrackPoint, limits: RecordingLimits): Boolean {
        val last = lastPoint ?: return true
        // 端末の時計を戻されても保存が止まらないよう、時刻の差は向きを問わない
        val interval = Duration.between(last.time, point.time).abs()
        return interval >= limits.saveInterval || point.distanceMetersTo(last) >= limits.saveDistanceMeters
    }

    fun didSave(point: TrackPoint) {
        lastPoint = point
        pointCount += 1
    }
}
