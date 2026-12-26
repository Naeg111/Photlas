package jp.photlas.recording

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.IOException
import java.time.Instant
import jp.photlas.recording.core.matching.CameraId
import jp.photlas.recording.core.matching.CameraTime
import jp.photlas.recording.core.matching.PhotoDetails
import jp.photlas.recording.core.matching.PhotoPixels
import jp.photlas.recording.core.matching.PhotoReading
import jp.photlas.recording.core.matching.TimeQrScanner
import jp.photlas.recording.core.matching.UtcOffset

/** 写真のファイルから、撮影場所の推定に使う情報を読む */
internal object PhotoReader : PhotoReading {
    /** QR コードを探すときの、写真の長い辺の長さ。もとの大きさのままだと、時間とメモリがかかる */
    private const val MAX_LENGTH_FOR_QR = 3_000

    override fun details(file: File): PhotoDetails {
        val exif = try {
            ExifInterface(file)
        } catch (_: IOException) {
            null
        }
        return PhotoDetails(
            camera = CameraId.of(
                make = exif?.getAttribute(ExifInterface.TAG_MAKE),
                model = exif?.getAttribute(ExifInterface.TAG_MODEL),
                serialNumber = exif?.getAttribute(ExifInterface.TAG_BODY_SERIAL_NUMBER),
            ),
            takenAt = exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)?.let(CameraTime::ofExif),
            offset = exif?.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL)?.let(UtcOffset::ofExif),
        )
    }

    override fun timeQrTime(file: File): Instant? = try {
        TimeQrScanner.findTime(readSmallPixels(file))
    } catch (_: IOException) {
        null
    }

    private fun readSmallPixels(file: File): PhotoPixels {
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
            val length = maxOf(info.size.width, info.size.height)
            if (length > MAX_LENGTH_FOR_QR) {
                val scale = MAX_LENGTH_FOR_QR.toDouble() / length
                // 極端に細長い写真でも、0にならないようにする（0だとアプリが落ちる）
                fun shrink(side: Int) = (side * scale).toInt().coerceAtLeast(1)
                decoder.setTargetSize(shrink(info.size.width), shrink(info.size.height))
            }
            // 画面に出すための場所に置くと、1ピクセルずつ読めない
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        return bitmap.toPixels().also { bitmap.recycle() }
    }

    private fun Bitmap.toPixels(): PhotoPixels {
        val argb = IntArray(width * height)
        getPixels(argb, 0, width, 0, 0, width, height)
        return PhotoPixels(width, height, argb)
    }
}
