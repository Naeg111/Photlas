package jp.photlas.recording.core.matching

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.util.UUID

/** OS の画面で選んだ写真1枚。端末やクラウドに聞く処理は、受け取るときまで行わない */
interface IncomingPhoto {
    /** 端末での名前 */
    val name: String
    val mimeType: String

    /** `jpg` のような、ファイルの種類 */
    val fileExtension: String

    /** 中身を読む。もう読めなければ null */
    fun open(): InputStream?
}

/**
 * 選んだ写真を、投稿が終わるまで置いておく場所。大きな写真を画面側に直接渡すと、メモリが足りなくなることがあるため。
 *
 * @param folder 選んだ写真だけを入れるフォルダ。なければ作る
 */
class PhotoInbox(private val folder: File) {
    /** @return 置いたファイル。読めなければ、途中まで写したものを消して null を返す */
    internal fun accept(photo: IncomingPhoto): File? {
        val file = File(folder, "${UUID.randomUUID()}.${photo.fileExtension}")
        return try {
            Files.createDirectories(folder.toPath())
            photo.open()?.use { Files.copy(it, file.toPath()) }?.let { file }
        } catch (_: IOException) {
            remove(file)
            null
        } catch (_: RuntimeException) {
            // 写真を渡す側のアプリ（クラウドなど）の失敗は、いろいろな例外で届く
            remove(file)
            null
        }
    }

    internal fun remove(file: File) {
        file.delete()
    }

    /** すべて消す。前にアプリが途中で終わったときの残り物も消える */
    fun removeAll() {
        folder.deleteRecursively()
    }
}
