package jp.photlas.recording.core

import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.time.Duration
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** Spec#165: 時刻合わせ用の QR コードのテスト */
class TimeQrCodeTest {
    @Test
    fun create_anyTime_usesStartOfThirtySeconds() {
        val cases = listOf(Triple(0.0, 0, 30_000L), Triple(29.5, 0, 500L), Triple(30.0, 30, 30_000L), Triple(61.0, 60, 29_000L))
        for ((seconds, start, remaining) in cases) {
            val code = TimeQrCode(at(seconds))
            assertEquals("photlas-time:1:${1_798_275_600 + start}", code.content)
            assertEquals(Duration.ofMillis(remaining), code.remaining)
        }
    }

    @Test
    fun startTimeFrom_ownContent_returnsStart() {
        assertEquals(at(30), TimeQrCode.startTimeFrom(TimeQrCode(at(59)).content))
    }

    @Test
    fun startTimeFrom_otherContent_returnsNull() {
        val contents = listOf(
            "https://example.com", "photlas-time:2:1798279200", "photlas-time:1:", "photlas-time:1:+179827920",
            "photlas-time:1:-179827920", "photlas-time:1:１７９８２７９２００", "photlas-time:1:1798279200000", "photlas-time:1:1798279200 ",
        )
        for (content in contents) assertNull(TimeQrCode.startTimeFrom(content), content)
    }

    @Test
    fun toSvg_always_canBeReadAsSameContent() {
        // Given
        val code = TimeQrCode(at(0))

        // When
        val (size, darkCells) = parseSvg(code.toSvg())

        // Then
        assertEquals(code.content, readQrCode(size, darkCells))
    }

    /** 1マスごとに「M横 縦h1v1h-1z」で描いた SVG から、黒いマスの場所を読む */
    private fun parseSvg(svg: String): Pair<Int, Set<Pair<Int, Int>>> {
        val size = assertNotNull(Regex("""viewBox="0 0 (\d+) \d+"""").find(svg)).groupValues[1].toInt()
        val cells = Regex("""M(\d+) (\d+)h1v1h-1z""").findAll(svg).map { it.groupValues[1].toInt() to it.groupValues[2].toInt() }
        return size to cells.toSet()
    }

    /** 画面と同じく白い余白を付けて大きくしてから、読み取る */
    private fun readQrCode(size: Int, darkCells: Set<Pair<Int, Int>>): String {
        val side = (size + 2 * MARGIN) * SCALE
        val pixels = IntArray(side * side) { index ->
            val cell = (index % side) / SCALE - MARGIN to (index / side) / SCALE - MARGIN
            if (cell in darkCells) 0x000000 else 0xFFFFFF
        }
        return QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(side, side, pixels)))).text
    }

    private companion object {
        const val MARGIN = 4
        const val SCALE = 8
    }
}
