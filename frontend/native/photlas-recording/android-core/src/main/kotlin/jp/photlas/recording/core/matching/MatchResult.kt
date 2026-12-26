package jp.photlas.recording.core.matching

/** @property code 画面側に渡す名前。`frontend/src/native/photoMatching.ts` と合わせる */
enum class Season(val code: String) {
    SUMMER("summer"),
    WINTER("winter"),
}

/**
 * カメラの時計の選択肢。
 *
 * @property id 答えるときに使う番号。毎回変わる
 * @property timeZoneName 例: `Asia/Taipei`。その時差だった地域の記録がなければ null
 * @property season 同じ地域の夏時間と冬時間が並ぶときだけ入れる
 * @property photoCount この時刻とみなすと、記録の時間に入る写真の枚数
 * @property isSelected 今使っているもの（選び直すときだけ true になる）
 */
data class ClockOption(
    val id: String,
    val offset: UtcOffset,
    val timeZoneName: String?,
    val season: Season?,
    val photoCount: Int,
    val isSelected: Boolean,
) {
    /** 「日本時間」のような名前を付けられるタイムゾーン。地域を表さないものは null */
    val regionalTimeZone: String? get() = timeZoneName?.takeIf { '/' in it && !it.startsWith("Etc/") }
}

/** 「このカメラの時計は、どの時刻に合わせていましたか？」 */
data class ClockQuestion(val id: String, val photoIds: List<String>, val options: List<ClockOption>)

/**
 * 撮影場所を推定できた写真。
 *
 * @property takenAt 撮影した場所の現地の日時
 * @property offset 撮影した場所の時差
 * @property isOffsetFromPhoto 実際の時刻を、写真に書かれた時差の記録から決めたか
 */
data class MatchedPhoto(
    val photoId: String,
    val latitude: Double,
    val longitude: Double,
    val confidence: PlaceConfidence,
    val takenAt: CameraTime,
    val offset: UtcOffset,
    val isOffsetFromPhoto: Boolean,
)

/**
 * @property unmatchedIds 撮影場所を推定できなかった写真
 * @property clockChoices カメラの時計を選び直せるもの
 */
data class MatchResult(
    val matched: List<MatchedPhoto>,
    val unmatchedIds: List<String>,
    val clockChoices: List<ClockQuestion>,
    val usesTimeQr: Boolean,
)

sealed interface MatchStep {
    /** 答えを受け取るまで、先に進めない */
    data class Question(val question: ClockQuestion) : MatchStep

    data class Done(val result: MatchResult) : MatchStep
}

/** こちらで出した番号ではない */
class UnknownIdException : Exception()
