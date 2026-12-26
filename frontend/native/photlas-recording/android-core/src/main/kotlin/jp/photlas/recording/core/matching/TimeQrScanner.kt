package jp.photlas.recording.core.matching

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.NotFoundException
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.multi.qrcode.QRCodeMultiReader
import java.time.Instant
import jp.photlas.recording.core.TimeQrCode

/**
 * 小さくした写真の中身。
 *
 * @property argb 左上から右へ、1ピクセルずつ並べた色
 */
class PhotoPixels(val width: Int, val height: Int, val argb: IntArray)

/** 写真に写った、時刻合わせ用の QR コードを探す。外とは通信しない */
object TimeQrScanner {
    private val HINTS = mapOf(DecodeHintType.TRY_HARDER to true)

    /** ほかの QR コードも写っていることがあるので、写っているものをすべて読む。見つからなければ null */
    fun findTime(pixels: PhotoPixels): Instant? {
        val bitmap = BinaryBitmap(HybridBinarizer(RGBLuminanceSource(pixels.width, pixels.height, pixels.argb)))
        return try {
            QRCodeMultiReader().decodeMultiple(bitmap, HINTS).firstNotNullOfOrNull { TimeQrCode.startTimeFrom(it.text) }
        } catch (_: NotFoundException) {
            null
        }
    }
}
