package jp.photlas.recording.core.matching

import java.time.Duration

/**
 * 一覧にある写真1枚の、照合の状態。
 *
 * @property order 選んだ順
 */
internal class ListedPhoto(val id: String, val order: Int, val details: PhotoDetails) {
    sealed interface Clock {
        /** カメラの時計が UTC から進んでいる長さ */
        val shift: Duration

        data class Offset(val offset: UtcOffset) : Clock {
            override val shift: Duration get() = offset.duration
        }

        data class TimeQr(override val shift: Duration) : Clock
    }

    /** 照合するように言われたか */
    var isListed = false

    /** カメラの時計がどの時刻か。決まるまで null */
    var clock: Clock? = null

    /** 撮影場所を推定できたか */
    var isMatched = false

    val usesTimeQr: Boolean get() = clock is Clock.TimeQr
    val offset: UtcOffset? get() = (clock as? Clock.Offset)?.offset
    val groupKey: PhotoGroup.Key? = details.takenAt?.let { PhotoGroup.Key(details.camera, it.day) }
}

/** 同じカメラ・同じ日（カメラの時計での日付）の写真の、時計の決め方 */
internal class PhotoGroup {
    data class Key(val camera: CameraId, val day: Long) : Comparable<Key> {
        override fun compareTo(other: Key): Int = compareValuesBy(this, other, { it.day }, { it.camera.sortKey })
    }

    /** 写真に書かれた時差のうち、そのまま使うもの */
    var photoOffsets = emptyList<UtcOffset>()

    /** いつもの時刻・質問の答え・選び直しで決めた時差 */
    var chosenOffset: UtcOffset? = null

    /** 選び直すときの選択肢 */
    var candidates = emptyList<UtcOffset>()

    /** 質問に答えずに閉じた。次に写真を選ぶまで、もう聞かない */
    var isDeclined = false
    var hasReselected = false
        private set

    /** 画面に出している、選び直しの選択肢 */
    var choice: ClockQuestion? = null

    val isUndecided: Boolean get() = chosenOffset == null && photoOffsets.isEmpty()

    /** 1つのカメラ・日の時差は1つにそろえる。ただし、写真に書かれた時差が使えるなら、写真ごとに従う */
    fun offsetFor(details: PhotoDetails): UtcOffset? =
        details.offset?.takeIf { it in photoOffsets } ?: chosenOffset ?: photoOffsets.lastOrNull()

    fun reselect(offset: UtcOffset) {
        photoOffsets = emptyList()
        chosenOffset = offset
        hasReselected = true
        choice = null
    }

    fun startNewPick() {
        isDeclined = false
        hasReselected = false
        choice = null
    }
}
