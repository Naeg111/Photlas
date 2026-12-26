package jp.photlas.recording

import android.icu.text.SimpleDateFormat
import android.icu.util.TimeZone
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import java.util.Date
import java.util.Locale
import jp.photlas.recording.core.matching.ClockOption
import jp.photlas.recording.core.matching.ClockQuestion
import jp.photlas.recording.core.matching.MatchStep
import jp.photlas.recording.core.matching.MatchedPhoto
import jp.photlas.recording.core.matching.PickedPhoto

// 画面側に渡す形（`frontend/src/native/photoMatching.ts` と合わせる）

internal fun PickedPhoto.toJsObject(url: String): JSObject =
    jsObject("id" to id, "url" to url, "name" to name, "type" to mimeType, "size" to byteCount)

/** @param language 画面の言語。例: `zh-TW` */
internal fun MatchStep.toJsObject(language: String): JSObject = when (this) {
    is MatchStep.Question -> jsObject("status" to "question", "question" to question.toJsObject(language))
    is MatchStep.Done -> jsObject(
        "status" to "done",
        "matches" to JSArray(result.matched.map { it.toJsObject() }),
        "unmatchedIds" to JSArray(result.unmatchedIds),
        "clockChoices" to JSArray(result.clockChoices.map { it.toJsObject(language) }),
        "usesTimeQr" to result.usesTimeQr,
    )
}

private fun ClockQuestion.toJsObject(language: String): JSObject = jsObject(
    "id" to id,
    "photoIds" to JSArray(photoIds),
    "options" to JSArray(options.map { it.toJsObject(language) }),
)

private fun ClockOption.toJsObject(language: String): JSObject = jsObject(
    "id" to id,
    "offsetMinutes" to offset.minutes,
    "placeName" to regionalTimeZone?.let { placeNameOf(it, language) },
    "season" to season?.code,
    "photoCount" to photoCount,
    "isSelected" to isSelected,
)

private fun MatchedPhoto.toJsObject(): JSObject = jsObject(
    "photoId" to photoId,
    "latitude" to latitude,
    "longitude" to longitude,
    "confidence" to confidence.code,
    "takenAt" to takenAt.text,
    "offsetMinutes" to offset.minutes,
    "isOffsetFromPhoto" to isOffsetFromPhoto,
)

/**
 * 例:「日本時間」。
 *
 * 国や都市の名前を使う形にする。ほかの形だと「中央ヨーロッパ時間」のように、どこの時刻か分かりにくい
 */
private fun placeNameOf(timeZoneName: String, language: String): String =
    SimpleDateFormat("VVVV", Locale.forLanguageTag(language))
        .apply { timeZone = TimeZone.getTimeZone(timeZoneName) }
        .format(Date())
