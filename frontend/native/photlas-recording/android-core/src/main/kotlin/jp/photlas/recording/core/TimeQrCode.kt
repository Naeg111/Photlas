package jp.photlas.recording.core

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.time.Duration
import java.time.Instant

/** 時刻合わせ用の QR コード（Spec#165 の 3.2）。カメラで撮っておくと、あとでカメラの時計のずれが分かる */
class TimeQrCode(time: Instant) {
    private val startMillis = Math.floorDiv(time.toEpochMilli(), INTERVAL.toMillis()) * INTERVAL.toMillis()

    /** QR に入れる文字 */
    val content = "$PREFIX${startMillis / 1_000}"

    /** 次に替えるまでの時間 */
    val remaining: Duration = INTERVAL - Duration.ofMillis(time.toEpochMilli() - startMillis)

    /** 1マスを1の大きさで描いた画像。白い余白は、画面側で付ける */
    fun toSvg(): String {
        val hints = mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 0)
        // 大きさを 0 にすると、1マスが1ピクセルになる
        val cells = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 0, 0, hints)
        val path = buildString {
            for (y in 0 until cells.height) for (x in 0 until cells.width) if (cells[x, y]) append("M$x ${y}h1v1h-1z")
        }
        return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cells.width} ${cells.height}" """ +
            """shape-rendering="crispEdges"><path d="$path"/></svg>"""
    }

    internal companion object {
        /** 中身を替える間隔。毎分0秒と30秒に替える */
        val INTERVAL: Duration = Duration.ofSeconds(30)

        /** アプリ専用の形式の印と、形の番号。iOS 版と合わせる */
        private const val PREFIX = "photlas-time:1:"
        private val DIGITS = Regex("[0-9]{1,12}")

        /** 読み取った QR の中身から、QR を出し始めた時刻を読む。Photlas の QR でなければ null */
        fun startTimeFrom(content: String): Instant? {
            if (!content.startsWith(PREFIX)) return null
            // toLong() は「+1」や全角の数字も受け付けるので、先に確かめる
            val digits = content.removePrefix(PREFIX).takeIf(DIGITS::matches) ?: return null
            return Instant.ofEpochSecond(digits.toLong())
        }
    }
}
