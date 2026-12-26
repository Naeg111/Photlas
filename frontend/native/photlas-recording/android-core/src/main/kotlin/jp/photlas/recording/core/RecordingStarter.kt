package jp.photlas.recording.core

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext

/**
 * 記録を始める前に、OS の画面で利用者に選んでもらうこと。この順番に求める。
 *
 * @property solves これを許してもらえば、なくなる理由
 */
enum class StartPrompt(internal vararg val solves: RecordingRefusal) {
    LOCATION_PERMISSION(RecordingRefusal.LOCATION_DENIED, RecordingRefusal.PRECISE_LOCATION_OFF),

    /** 端末の位置情報そのものを、オンにしてもらう */
    LOCATION_SWITCH(RecordingRefusal.LOCATION_OFF),
    NOTIFICATION_PERMISSION(RecordingRefusal.NOTIFICATIONS_OFF),
}

/**
 * 要る許可を求めてから、記録を始める。
 *
 * @param dispatcher [Recorder] を1つずつ動かす場所
 */
class RecordingStarter(private val recorder: Recorder, private val dispatcher: CoroutineDispatcher) {
    /**
     * 始められなければ、理由を返す。
     *
     * @param prompt OS の画面を出し、利用者が答えるまで待つ処理。断られたかどうかは、このあとの端末の状態で分かる
     */
    suspend fun start(prompt: suspend (StartPrompt) -> Unit): RecordingRefusal? {
        for (step in StartPrompt.entries) {
            if (withContext(dispatcher) { recorder.findRefusal() } in step.solves) prompt(step)
        }
        return withContext(dispatcher) { recorder.start() }
    }
}
