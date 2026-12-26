package jp.photlas.recording.core

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.time.Duration
import java.time.Instant

/** 時刻合わせ用の QR コード（Spec#165 の 3.2）。カメラで撮っておくと、あとでカメラの時計のずれが分かる */
class TimeQrCode(time: Instant) {
    private val startMillis = Math.floorDiv(time.toEpochMilli(), INTERVAL_MILLIS) * INTERVAL_MILLIS

    /** QR に入れる文字。読み取る側（Spec#165）・iOS 版と合わせる */
    val content = "photlas-time:1:${startMillis / 1_000}"

    /** 次に替えるまでの時間 */
    val remaining: Duration = Duration.ofMillis(startMillis + INTERVAL_MILLIS - time.toEpochMilli())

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

    private companion object {
        /** 中身を替える間隔。毎分0秒と30秒に替える */
        const val INTERVAL_MILLIS = 30_000L
    }
}
