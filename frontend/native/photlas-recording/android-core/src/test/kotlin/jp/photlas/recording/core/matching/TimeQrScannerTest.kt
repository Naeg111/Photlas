package jp.photlas.recording.core.matching

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.awt.Color
import java.awt.Graphics2D
import java.awt.image.BufferedImage
import java.util.Random
import jp.photlas.recording.core.TimeQrCode
import jp.photlas.recording.core.at
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Spec#165（3.2）: 写真に写った時刻合わせ用の QR コードを探すテスト */
class TimeQrScannerTest {
    private val content = TimeQrCode(at(30)).content

    /** 明るさにむらのある、写真のような背景 */
    private fun photo(draw: (Graphics2D) -> Unit): PhotoPixels {
        val image = BufferedImage(1_500, 1_000, BufferedImage.TYPE_INT_RGB)
        val random = Random(1)
        for (y in 0 until image.height) for (x in 0 until image.width) {
            val level = 40 + x / 15 + random.nextInt(40)
            image.setRGB(x, y, Color(level, level, level).rgb)
        }
        image.createGraphics().apply(draw).dispose()
        return PhotoPixels(image.width, image.height, image.getRGB(0, 0, image.width, image.height, null, 0, image.width))
    }

    /** 白い余白の付いた QR コードを、中心を合わせて描く */
    private fun Graphics2D.drawQr(content: String, centerX: Int, size: Int, degrees: Double = 0.0) {
        val cells = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, size, size)
        val image = BufferedImage(size, size, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until size) for (x in 0 until size) image.setRGB(x, y, if (cells[x, y]) 0x202020 else 0xE8E8E8)
        rotate(Math.toRadians(degrees), centerX.toDouble(), 500.0)
        drawImage(image, centerX - size / 2, 500 - size / 2, null)
        rotate(-Math.toRadians(degrees), centerX.toDouble(), 500.0)
    }

    @Test
    fun findTime_qrInPhoto_returnsItsTime() {
        for ((size, degrees) in listOf(150 to 0.0, 300 to 20.0, 300 to 90.0, 900 to 180.0)) {
            val pixels = photo { it.drawQr(content, centerX = 750, size, degrees) }
            assertEquals(at(30), TimeQrScanner.findTime(pixels), "大きさ $size・傾き $degrees")
        }
    }

    @Test
    fun findTime_otherQrInSamePhoto_returnsTimeOfOurs() {
        val pixels = photo {
            it.drawQr("https://example.com", centerX = 350, size = 400)
            it.drawQr(content, centerX = 1_100, size = 300)
        }
        assertEquals(at(30), TimeQrScanner.findTime(pixels))
    }

    @Test
    fun findTime_noTimeQr_returnsNull() {
        assertNull(TimeQrScanner.findTime(photo {}))
        assertNull(TimeQrScanner.findTime(photo { it.drawQr("https://example.com", centerX = 750, size = 400) }))
    }
}
