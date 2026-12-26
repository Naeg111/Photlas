package jp.photlas.recording.core.matching

/** QR コードも時差の記録も使えない写真の、カメラの時計の決め方（Spec#165 の 3.3.3 の3・4） */
internal class ClockRules(private val timeline: PhoneTimeline, memory: CameraMemory, group: PhotoGroup.Key) {
    sealed interface Verdict {
        data class Use(val offset: UtcOffset) : Verdict

        /** @property offsets 記録に入る写真が多い順 */
        data class Ask(val offsets: List<UtcOffset>) : Verdict

        /** どの時刻とみなしても、記録に入る写真がない */
        data object LeaveOut : Verdict
    }

    private val phoneOffsets = timeline.phoneOffsetsAround(group.day)
    private val phoneOffset = timeline.phoneOffsetOn(group.day)
    private val usual = phoneOffset?.let { memory.usualOffset(group.camera, it) }
    private val last = memory.lastOffset(group.camera)

    /** 新しいカメラは比べる相手がないので、最近ほかの時差の場所にいたなら確認する */
    private val isNewCameraOnTrip = last == null && timeline.allPhoneOffsets.size > 1

    /** 選択肢になりうる時差。カメラの時計を選び直すときにも使う */
    val candidates: List<UtcOffset> = buildList {
        addAll(listOfNotNull(usual, last))
        addAll(phoneOffsets)
        if (isNewCameraOnTrip) addAll(timeline.allPhoneOffsets)
    }.distinct()

    fun judge(times: List<CameraTime>): Verdict {
        // 前後1日に記録がなければ、どの時刻とみなしても入らない
        if (phoneOffsets.isEmpty()) return Verdict.LeaveOut
        // 同じ枚数なら、もとの順のままになる
        val options = candidates.sortedByDescending { timeline.count(times, it) }
        if (timeline.count(times, options.first()) == 0) return Verdict.LeaveOut
        val expected = findExpected() ?: return Verdict.Ask(options)

        val expectedCount = timeline.count(times, expected)
        val better = options.filter { timeline.count(times, it) > expectedCount }
        // カメラの時計はふだん変えないので、同じ枚数なら、いつもの時刻を優先する
        return if (better.isEmpty()) Verdict.Use(expected) else Verdict.Ask(better + expected)
    }

    /** 聞かなくてもよい時差。初めての状況なら null */
    private fun findExpected(): UtcOffset? = when {
        phoneOffset == null -> null
        usual != null -> usual
        last != null -> phoneOffset.takeIf { it == last }
        else -> phoneOffset.takeIf { !isNewCameraOnTrip }
    }
}
